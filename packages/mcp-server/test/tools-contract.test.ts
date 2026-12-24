import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserDriver, Capability } from "@dia-mcp/drivers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FULL_TOOL_CATALOG, createDiaMcpServer } from "../src/index.js";

function makeFullMockDriver(): BrowserDriver {
  const caps = new Set<Capability>([
    "profile_list",
    "tab_list",
    "tab_open",
    "tab_close",
    "window_manage",
    "snapshot",
    "interact",
    "screenshot",
    "console",
    "network",
    "perf_trace",
    "tab_groups",
  ]);
  return {
    tier: "cdp-attach",
    capabilities: caps,
    listProfiles: vi.fn().mockResolvedValue([{ name: "Work", index: 1, tabCount: 1 }]),
    listTabs: vi.fn().mockResolvedValue([
      {
        id: "t1",
        title: "Docs",
        url: "https://example.com/docs",
        profile: "Work",
        loading: false,
        isFavorite: false,
        isPinned: false,
        isFocused: true,
      },
    ]),
    captureAxTree: vi
      .fn()
      .mockResolvedValueOnce([
        {
          nodeId: "n1",
          role: "button",
          name: "Save",
          backendDOMNodeId: 10,
        },
      ])
      .mockResolvedValueOnce([
        {
          nodeId: "n1",
          role: "button",
          name: "Saved!",
          backendDOMNodeId: 10,
        },
      ]),
    inspectNetwork: vi.fn().mockResolvedValue({
      reqId: "r1",
      method: "GET",
      url: "https://example.com/api/me",
      status: 200,
      requestHeaders: {
        Authorization: "Bearer supersecret123",
        Cookie: "sid=abc",
        Accept: "application/json",
      },
      responseBody: '{"token":"ghp_1234567890abcdefghij"}',
    }),
  };
}

async function connectInMemory(options: Parameters<typeof createDiaMcpServer>[0]) {
  const handle = createDiaMcpServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "contract-test", version: "0.0.1" });
  await Promise.all([handle.server.connect(serverTransport), client.connect(clientTransport)]);
  return { handle, client };
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("MCP toolset contract tests", () => {
  it("registers strictly filtered tools per preset with complete annotations", async () => {
    const { client } = await connectInMemory({
      preset: "slim",
      drivers: [makeFullMockDriver()],
      isKillSwitchActive: () => false,
    });
    const slimList = await client.listTools();
    expect(slimList.tools.length).toBeLessThan(FULL_TOOL_CATALOG.length);
    for (const tool of slimList.tools) {
      expect(tool.annotations).toBeDefined();
    }
    await client.close();

    const full = await connectInMemory({
      preset: "full",
      drivers: [makeFullMockDriver()],
      isKillSwitchActive: () => false,
    });
    const fullList = await full.client.listTools();
    expect(fullList.tools.length).toBe(FULL_TOOL_CATALOG.length);
    await full.client.close();
  });

  it("frames dia_snapshot output in session nonce and supports diffFromGeneration", async () => {
    const { client, handle } = await connectInMemory({
      preset: "standard",
      mode: "read-only",
      boundProfile: "Work",
      drivers: [makeFullMockDriver()],
      isKillSwitchActive: () => false,
    });

    const first = await client.callTool({ name: "dia_snapshot", arguments: { tabId: "t1" } });
    const firstText = (first.content as Array<{ text: string }>)[0]?.text ?? "";
    expect(firstText).toContain(`nonce="${handle.framer.getNonce()}"`);

    const second = await client.callTool({
      name: "dia_snapshot",
      arguments: { tabId: "t1", diffFromGeneration: 1 },
    });
    const secondText = (second.content as Array<{ text: string }>)[0]?.text ?? "";
    expect(secondText).toContain("Saved!");
    await client.close();
  });

  it("redacts auth headers and secrets in dia_network_inspect by default", async () => {
    const { client } = await connectInMemory({
      preset: "devtools",
      mode: "read-only",
      drivers: [makeFullMockDriver()],
      isKillSwitchActive: () => false,
    });

    const res = await client.callTool({
      name: "dia_network_inspect",
      arguments: { tabId: "t1", reqId: "r1" },
    });
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? "";
    expect(text).not.toContain("supersecret123");
    expect(text).not.toContain("ghp_1234567890abcdefghij");
    expect(text).toContain("[REDACTED]");
    await client.close();
  });

  it("blocks path traversal and symlink escapes in resolveUploadPath", () => {
    const root = mkdtempSync(join(tmpdir(), "dia-upload-root-"));
    const outside = mkdtempSync(join(tmpdir(), "dia-upload-outside-"));
    tempDirs.push(root, outside);

    const safeFile = join(root, "ok.txt");
    const secretFile = join(outside, "secret.txt");
    writeFileSync(safeFile, "hello");
    writeFileSync(secretFile, "top-secret");

    const symlinkPath = join(root, "escape.txt");
    symlinkSync(secretFile, symlinkPath);

    const { context } = createDiaMcpServer({
      allowedUploadRoots: [root],
      drivers: [makeFullMockDriver()],
    });

    expect(context.resolveUploadPath(safeFile)).toEqual({
      allowed: true,
      realPath: realpathSync(safeFile),
    });
    expect(context.resolveUploadPath(join(root, "../outside/secret.txt")).allowed).toBe(false);
    expect(context.resolveUploadPath(symlinkPath).allowed).toBe(false);
  });

  it("exposes MCP resources and all 5 prompts", async () => {
    const { client } = await connectInMemory({
      preset: "standard",
      drivers: [makeFullMockDriver()],
      isKillSwitchActive: () => false,
    });
    const resources = await client.listResources();
    expect(resources.resources.map((r) => r.uri)).toEqual(
      expect.arrayContaining(["dia://session/state", "dia://tabs", "dia://profiles"]),
    );

    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((p) => p.name)).toEqual(
      expect.arrayContaining([
        "dia:debug-page",
        "dia:audit-cwv",
        "dia:synthesize-tabs",
        "dia:auth-cookie-diagnose",
        "dia:a11y-check",
      ]),
    );
    await client.close();
  });
});
