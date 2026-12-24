import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiaExtensionDriver } from "../src/extension/extension-driver.js";
import { FrameDecoder, MAX_IPC_MESSAGE_BYTES, encodeFrame } from "../src/ipc/framing.js";
import {
  LocalIpcClient,
  LocalIpcServer,
  createPairingCode,
  signHandshake,
  verifyHandshake,
} from "../src/ipc/local-ipc.js";

describe("IPC length-prefixed JSON framing", () => {
  it("round-trips single and multiple frames including fragmented chunks", () => {
    const decoder = new FrameDecoder();
    const frameA = encodeFrame({ hello: "world", n: 1 });
    const frameB = encodeFrame({ items: ["a", "b", "c"], ok: true });
    const combined = Buffer.concat([frameA, frameB]);

    const part1 = combined.subarray(0, 3);
    const part2 = combined.subarray(3, frameA.byteLength + 5);
    const part3 = combined.subarray(frameA.byteLength + 5);

    expect(decoder.push(part1)).toEqual([]);
    expect(decoder.push(part2)).toEqual([{ hello: "world", n: 1 }]);
    expect(decoder.push(part3)).toEqual([{ items: ["a", "b", "c"], ok: true }]);
  });

  it("writes a 4-byte little-endian uint32 length prefix", () => {
    const payload = { ping: true };
    const frame = encodeFrame(payload);
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    expect(frame.readUInt32LE(0)).toBe(body.byteLength);
    expect(frame.subarray(4).equals(body)).toBe(true);
  });

  it("rejects oversized frames on both encode and decode", () => {
    expect(MAX_IPC_MESSAGE_BYTES).toBe(4 * 1024 * 1024);

    const oversized = { data: "x".repeat(MAX_IPC_MESSAGE_BYTES + 1) };
    expect(() => encodeFrame(oversized)).toThrow(/exceeds maximum/);

    const decoder = new FrameDecoder(128);
    const header = Buffer.alloc(4);
    header.writeUInt32LE(129, 0);
    expect(() => decoder.push(header)).toThrow(/exceeds maximum/);
  });

  it("rejects non-JSON-serializable payloads", () => {
    expect(() => encodeFrame(undefined)).toThrow(TypeError);
  });
});

describe("IPC HMAC pairing & handshake helpers", () => {
  it("generates 6-digit numeric pairing codes", () => {
    for (let i = 0; i < 20; i++) {
      const code = createPairingCode();
      expect(code).toMatch(/^\d{6}$/);
    }
  });

  it("verifies valid HMAC-SHA256 signatures and rejects invalid ones", () => {
    const secret = createPairingCode();
    const nonce = "abc123nonce";
    const sig = signHandshake(secret, nonce);

    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyHandshake(secret, nonce, sig)).toBe(true);
    expect(verifyHandshake("wrong-secret", nonce, sig)).toBe(false);
    expect(verifyHandshake(secret, "other-nonce", sig)).toBe(false);
    expect(verifyHandshake(secret, nonce, "short")).toBe(false);
    expect(verifyHandshake(secret, nonce, "")).toBe(false);
  });
});

describe("LocalIpcServer and LocalIpcClient over Unix socket", () => {
  const tempDirs: string[] = [];
  const servers: LocalIpcServer[] = [];
  const clients: LocalIpcClient[] = [];

  async function createSocketPath(): Promise<string> {
    if (process.platform === "win32") {
      return `\\\\.\\pipe\\dia-mcp-test-${randomUUID()}`;
    }
    const dir = await mkdtemp(join(tmpdir(), "dia-mcp-ipc-"));
    tempDirs.push(dir);
    return join(dir, "nmh.sock");
  }

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.close();
    }
    for (const server of servers.splice(0)) {
      await server.close();
    }
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("accepts valid HMAC handshake, enforces 0600 mode, and round-trips RPC calls", async () => {
    const address = await createSocketPath();
    const secret = "test-shared-secret";

    const server = new LocalIpcServer({
      address,
      secret,
      onRequest: async (method, params) => {
        if (method === "echo") {
          return { echoed: params };
        }
        throw new Error(`Unknown method: ${method}`);
      },
    });
    servers.push(server);
    await server.start();

    if (process.platform !== "win32") {
      const info = await stat(address);
      expect(info.mode & 0o777).toBe(0o600);
    }

    const client = new LocalIpcClient({
      address,
      secret,
      onRequest: async (method, params) => ({ fromClient: true, method, params }),
    });
    clients.push(client);
    await client.connect();

    expect(server.authenticatedClientCount).toBe(1);
    const serverReply = await client.call<{ echoed: { msg: string } }>("echo", { msg: "hi" });
    expect(serverReply).toEqual({ echoed: { msg: "hi" } });

    const clientReply = await server.call("ping", { step: 2 });
    expect(clientReply).toEqual({ fromClient: true, method: "ping", params: { step: 2 } });

    await expect(client.call("missing")).rejects.toThrow("Unknown method: missing");
  });

  it("rejects clients with an invalid HMAC handshake", async () => {
    const address = await createSocketPath();
    const server = new LocalIpcServer({ address, secret: "correct-secret" });
    servers.push(server);
    await server.start();

    const badClient = new LocalIpcClient({ address, secret: "wrong-secret" });
    clients.push(badClient);

    await expect(badClient.connect()).rejects.toThrow(/Invalid handshake|closed/);
    expect(server.authenticatedClientCount).toBe(0);
  });

  it("triggers idleTimeoutMs callback after inactivity", async () => {
    const address = await createSocketPath();
    const onIdle = vi.fn();

    const server = new LocalIpcServer({
      address,
      secret: "idle-secret",
      idleTimeoutMs: 40,
      onIdle,
    });
    servers.push(server);
    await server.start();

    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});

describe("DiaExtensionDriver", () => {
  it("declares expected tier and capabilities", () => {
    const driver = new DiaExtensionDriver({ rpcCall: vi.fn() });
    expect(driver.tier).toBe("extension-nmh");
    expect([...driver.capabilities].sort()).toEqual(
      [
        "console",
        "interact",
        "network",
        "profile_list",
        "screenshot",
        "snapshot",
        "tab_close",
        "tab_groups",
        "tab_list",
        "tab_open",
        "window_manage",
      ].sort(),
    );
  });

  it("forwards all BrowserDriver methods over injected rpcCall and close hook", async () => {
    const rpcCall = vi.fn(async (method: string, params?: unknown) => {
      switch (method) {
        case "listProfiles":
          return [{ name: "Default", index: 0, tabCount: 1 }];
        case "listTabs":
          return [
            {
              id: "1",
              title: "Example",
              url: "https://example.com",
              profile: "Default",
              loading: false,
              isFavorite: false,
              isPinned: false,
              isFocused: true,
            },
          ];
        case "openTab":
          return {
            id: "2",
            title: "",
            url: (params as { url: string }).url,
            profile: "Default",
            loading: true,
            isFavorite: false,
            isPinned: false,
            isFocused: false,
          };
        case "navigate":
          return { url: "https://example.com/next", title: "Next" };
        case "captureAxTree":
          return [{ nodeId: "n1", role: "RootWebArea", name: "Example" }];
        case "screenshot":
          return { mimeType: "image/png", base64: "AAAA", redactedRects: 0 };
        case "evaluateJs":
          return 42;
        case "listConsole":
          return [{ id: 1, ts: "2026-01-01T00:00:00Z", level: "log", text: "ok" }];
        case "listNetwork":
          return [{ reqId: "r1", method: "GET", url: "https://example.com", status: 200 }];
        case "inspectNetwork":
          return {
            reqId: "r1",
            method: "GET",
            url: "https://example.com",
            status: 200,
          };
        case "manageTabGroup":
          return { groupId: 7, title: "dia-mcp", color: "blue", tabIds: [2] };
        default:
          return undefined;
      }
    });
    const closeHook = vi.fn(async () => {});
    const driver = new DiaExtensionDriver({ rpcCall, close: closeHook });

    expect(await driver.listProfiles()).toHaveLength(1);
    expect(await driver.listTabs("Default")).toHaveLength(1);
    expect((await driver.openTab("https://example.com", { background: true })).id).toBe("2");
    await driver.closeTab("2");
    expect(await driver.navigate("1", { url: "https://example.com/next", action: "goto" })).toEqual(
      { url: "https://example.com/next", title: "Next" },
    );
    expect(await driver.captureAxTree("1")).toHaveLength(1);
    expect((await driver.screenshot("1", { format: "png" })).mimeType).toBe("image/png");
    await driver.click("1", { uid: "btn-1" });
    await driver.typeText("1", { selector: "input" }, "hello", { pressEnter: true });
    expect(await driver.evaluateJs("1", "6 * 7", { world: "isolated" })).toBe(42);
    expect(await driver.listConsole("1", { levels: ["log"], limit: 10 })).toHaveLength(1);
    expect(await driver.listNetwork("1", { limit: 10, statusFilter: "2xx" })).toHaveLength(1);
    expect(await driver.inspectNetwork("1", "r1")).toMatchObject({ reqId: "r1", status: 200 });
    await driver.emulate("1", { colorScheme: "dark" });
    expect(
      await driver.manageTabGroup({
        action: "create",
        title: "dia-mcp",
        color: "blue",
        tabIds: [2],
      }),
    ).toEqual({ groupId: 7, title: "dia-mcp", color: "blue", tabIds: [2] });
    await driver.close();

    expect(closeHook).toHaveBeenCalledTimes(1);
    expect(rpcCall).toHaveBeenCalledWith("listTabs", { profile: "Default" });
    expect(rpcCall).toHaveBeenCalledWith("openTab", {
      url: "https://example.com",
      background: true,
    });
    expect(rpcCall).toHaveBeenCalledWith("closeTab", { tabId: "2" });
    expect(rpcCall).toHaveBeenCalledWith("click", { tabId: "1", target: { uid: "btn-1" } });
    expect(rpcCall).toHaveBeenCalledWith("typeText", {
      tabId: "1",
      target: { selector: "input" },
      text: "hello",
      pressEnter: true,
    });
    expect(rpcCall).toHaveBeenCalledWith("emulate", { tabId: "1", colorScheme: "dark" });
  });
});
