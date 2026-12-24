import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  DiaIsolatedCdpDriver,
  type IsolatedProcessHandle,
  buildIsolatedLaunchArgs,
} from "../src/cdp/cdp-isolated-driver.js";
import {
  DiaCdpLiveDriver,
  createLoopbackCdpConnector,
  summarizePerfTrace,
} from "../src/cdp/cdp-live-driver.js";
import {
  CdpProtocolError,
  CdpSession,
  type CdpTransport,
  PipeCdpTransport,
  RingBuffer,
  WebSocketCdpTransport,
  type WebSocketLike,
  filterAliveTargets,
} from "../src/cdp/cdp-session.js";
import { AppleScriptTabBackup } from "../src/cdp/tab-backup.js";
import type { ConsoleEntry, TabHandle } from "../src/interface.js";
import { TransportRouter } from "../src/router.js";

class MockCdpTransport implements CdpTransport {
  readonly sent: Array<Record<string, unknown>> = [];
  private handlers: Array<(raw: string) => void> = [];
  closed = false;
  onSend?: (msg: Record<string, unknown>, transport: MockCdpTransport) => void;

  async send(raw: string): Promise<void> {
    if (this.closed) {
      throw new Error("Transport closed");
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    this.sent.push(parsed);
    this.onSend?.(parsed, this);
  }

  onMessage(handler: (raw: string) => void): void {
    this.handlers.push(handler);
  }

  emit(payload: Record<string, unknown>): void {
    const raw = JSON.stringify(payload);
    for (const handler of this.handlers) {
      handler(raw);
    }
  }

  emitRaw(raw: string): void {
    for (const handler of this.handlers) {
      handler(raw);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.handlers = [];
  }
}

class FakeWebSocket implements WebSocketLike {
  readyState = 0;
  readonly sent: string[] = [];
  closed = false;
  private listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(readonly url: string) {}

  addEventListener(
    type: "open" | "message" | "error" | "close",
    listener: (event: unknown) => void,
    options?: { once?: boolean },
  ): void {
    const list = this.listeners.get(type) ?? [];
    const wrapped = (event: unknown): void => {
      listener(event);
      if (options?.once) {
        this.listeners.set(
          type,
          (this.listeners.get(type) ?? []).filter((fn) => fn !== wrapped),
        );
      }
    };
    list.push(wrapped);
    this.listeners.set(type, list);
  }

  trigger(type: "open" | "message" | "error" | "close", event?: unknown): void {
    if (type === "open") this.readyState = 1;
    if (type === "close") this.readyState = 3;
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      fn(event);
    }
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.trigger("close");
  }
}

function makeTab(overrides: Partial<TabHandle> = {}): TabHandle {
  return {
    id: "t1",
    title: "Example",
    url: "https://example.com",
    profile: "Work",
    loading: false,
    isFavorite: false,
    isPinned: false,
    isFocused: false,
    ...overrides,
  };
}

describe("RingBuffer", () => {
  it("caps entries at maxSize and evicts oldest items", () => {
    const buf = new RingBuffer<number>(3);
    buf.push(1);
    buf.push(2);
    buf.push(3);
    buf.push(4);
    expect(buf.maxSize).toBe(3);
    expect(buf.length).toBe(3);
    expect(buf.toArray()).toEqual([2, 3, 4]);
  });

  it("defaults maxSize to 500 and validates positive integers", () => {
    const buf = new RingBuffer<number>();
    expect(buf.maxSize).toBe(500);
    expect(() => new RingBuffer<number>(0)).toThrow(RangeError);
    expect(() => new RingBuffer<number>(-5)).toThrow(RangeError);
    expect(() => new RingBuffer<number>(1.5)).toThrow(RangeError);
  });

  it("collapses consecutive duplicates by key and increments repeatCount", () => {
    const buf = new RingBuffer<ConsoleEntry>(10, (e) => `${e.level}:${e.text}`);
    buf.push({ id: 1, ts: "2026-01-01T00:00:00.000Z", level: "warn", text: "deprecated" });
    buf.push({ id: 2, ts: "2026-01-01T00:00:01.000Z", level: "warn", text: "deprecated" });
    buf.push({ id: 3, ts: "2026-01-01T00:00:02.000Z", level: "warn", text: "deprecated" });
    buf.push({ id: 4, ts: "2026-01-01T00:00:03.000Z", level: "log", text: "other" });
    buf.push({ id: 5, ts: "2026-01-01T00:00:04.000Z", level: "warn", text: "deprecated" });

    const items = buf.toArray();
    expect(items).toHaveLength(3);
    expect(items[0]?.repeatCount).toBe(3);
    expect(items[1]?.text).toBe("other");
    expect(items[2]?.repeatCount).toBeUndefined();
  });

  it("supports find, filter, and clear", () => {
    const buf = new RingBuffer<{ id: number; ok: boolean }>(5);
    buf.push({ id: 1, ok: true });
    buf.push({ id: 2, ok: false });
    expect(buf.find((x) => x.id === 2)).toEqual({ id: 2, ok: false });
    expect(buf.filter((x) => x.ok)).toEqual([{ id: 1, ok: true }]);
    buf.clear();
    expect(buf.length).toBe(0);
  });
});

describe("PipeCdpTransport", () => {
  it("handles split multi-byte UTF-8 chunks and coalesced NUL-delimited frames", async () => {
    const readable = new PassThrough();
    const writable = new PassThrough();
    const transport = new PipeCdpTransport(readable, writable);

    const received: string[] = [];
    transport.onMessage((raw) => received.push(raw));

    // Split a frame containing a 3-byte UTF-8 character across chunks.
    const msg1 = Buffer.from('{"id":1,"text":"café 🚀"}\0', "utf8");
    const msg2 = Buffer.from('{"id":2}\0\0{"id":3}\0', "utf8");

    readable.write(msg1.subarray(0, 12));
    readable.write(msg1.subarray(12, 21)); // mid UTF-8 sequence
    readable.write(Buffer.concat([msg1.subarray(21), msg2]));

    expect(received).toEqual(['{"id":1,"text":"café 🚀"}', '{"id":2}', '{"id":3}']);

    const written: Buffer[] = [];
    writable.on("data", (chunk: Buffer) => written.push(chunk));
    await transport.send('{"id":99}');
    expect(Buffer.concat(written).toString("utf8")).toBe('{"id":99}\0');

    await transport.close();
    await expect(transport.send('{"id":100}')).rejects.toThrow("closed");
  });
});

describe("WebSocketCdpTransport", () => {
  it("connects with injected constructor, sends/receives messages, and closes", async () => {
    let instance: FakeWebSocket | null = null;
    class TestWs extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        instance = this;
      }
    }

    const promise = WebSocketCdpTransport.connect("ws://127.0.0.1:9333/devtools/browser/abc", {
      WebSocketImpl: TestWs,
      timeoutMs: 1_000,
    });
    expect(instance).not.toBeNull();
    instance?.trigger("open");
    const transport = await promise;

    const received: string[] = [];
    transport.onMessage((raw) => received.push(raw));
    instance?.trigger("message", { data: '{"id":1}' });
    instance?.trigger("message", { data: new TextEncoder().encode('{"id":2}') });

    await transport.send('{"id":3,"method":"Target.getTargets"}');
    expect(instance?.sent).toEqual(['{"id":3,"method":"Target.getTargets"}']);
    expect(received).toEqual(['{"id":1}', '{"id":2}']);

    await transport.close();
    expect(instance?.closed).toBe(true);
    await expect(transport.send("{}")).rejects.toThrow("not open");
  });

  it("times out if socket never opens", async () => {
    const ws = new FakeWebSocket("ws://127.0.0.1:9999");
    class NeverOpenWs extends FakeWebSocket {
      constructor() {
        super(ws.url);
      }
    }
    await expect(
      WebSocketCdpTransport.connect("ws://127.0.0.1:9999", {
        WebSocketImpl: NeverOpenWs,
        timeoutMs: 25,
      }),
    ).rejects.toThrow("timed out");
  });
});

describe("CdpSession", () => {
  it("correlates out-of-order responses, surfaces protocol errors, and dispatches events", async () => {
    const transport = new MockCdpTransport();
    const session = new CdpSession(transport, { sessionId: "sess-1" });

    const p1 = session.send<{ ok: boolean }>("Domain.first", { a: 1 });
    const p2 = session.send("Domain.fail");

    expect(transport.sent[0]).toEqual({
      id: 1,
      method: "Domain.first",
      params: { a: 1 },
      sessionId: "sess-1",
    });

    transport.emit({
      id: 2,
      error: { code: -32000, message: "Boom" },
      sessionId: "sess-1",
    });
    transport.emit({ id: 1, result: { ok: true }, sessionId: "sess-1" });

    await expect(p2).rejects.toBeInstanceOf(CdpProtocolError);
    await expect(p1).resolves.toEqual({ ok: true });

    const events: Array<{ params: Record<string, unknown>; sessionId?: string }> = [];
    const unsub = session.on("Page.loadEventFired", (params, sid) => {
      events.push({ params, sessionId: sid });
    });

    // Wrong sessionId ignored
    transport.emit({ method: "Page.loadEventFired", params: { n: 1 }, sessionId: "other" });
    transport.emit({ method: "Page.loadEventFired", params: { n: 2 }, sessionId: "sess-1" });
    unsub();
    transport.emit({ method: "Page.loadEventFired", params: { n: 3 }, sessionId: "sess-1" });

    expect(events).toEqual([{ params: { n: 2 }, sessionId: "sess-1" }]);
  });

  it("rejects timed-out commands and pending calls on close()", async () => {
    const transport = new MockCdpTransport();
    const onProtocolError = vi.fn();
    const session = new CdpSession(transport, { defaultTimeoutMs: 500, onProtocolError });

    await expect(session.send("Slow.cmd", undefined, { timeoutMs: 25 })).rejects.toThrow(
      "timed out",
    );

    session.on("Any.evt", () => {});
    transport.emitRaw("{not-json");
    expect(onProtocolError).toHaveBeenCalledTimes(1);

    const pending = session.send("Hanging.cmd");
    await session.close();
    await expect(pending).rejects.toThrow("closed");
    expect(transport.closed).toBe(true);
    await expect(session.send("After.close")).rejects.toThrow("closed");
  });
});

describe("filterAliveTargets", () => {
  it("drops sleeping tabs (pid === 0) and non-page targets", () => {
    const targets = [
      { id: "1", type: "page", pid: 4200 },
      { id: "2", type: "page", pid: 0 },
      { id: "3", type: "iframe", pid: 4200 },
      { id: "4", type: "service_worker", pid: 5000 },
      { id: "5", pid: 4300 },
      { id: "6", type: "page" },
    ];
    expect(filterAliveTargets(targets).map((t) => t.id)).toEqual(["1", "5", "6"]);
  });
});

describe("buildIsolatedLaunchArgs", () => {
  it("builds safe isolated args with optional headless and windowSize", () => {
    const args = buildIsolatedLaunchArgs({
      userDataDir: "/tmp/dia-isolated-profile",
      headless: true,
      windowSize: { width: 1440, height: 900 },
    });
    expect(args).toEqual([
      "--remote-debugging-pipe",
      "--user-data-dir=/tmp/dia-isolated-profile",
      "--no-first-run",
      "--no-default-browser-check",
      "--headless=new",
      "--window-size=1440,900",
    ]);
  });

  it("rejects any userDataDir ending in /User Data or \\User Data", () => {
    const badPaths = [
      "/Users/test/Library/Application Support/Dia/User Data",
      "/Users/test/Library/Application Support/Dia/User Data/",
      "C:\\Users\\test\\AppData\\Local\\Dia\\User Data",
      "C:\\Users\\test\\AppData\\Local\\Dia\\User Data\\",
      "User Data",
      "   ",
    ];
    for (const dir of badPaths) {
      expect(() => buildIsolatedLaunchArgs({ userDataDir: dir })).toThrow();
    }
  });
});

describe("DiaIsolatedCdpDriver", () => {
  it("spawns via injectable factory, creates/cleans ephemeral temp dir, and delegates CDP calls", async () => {
    const transport = new MockCdpTransport();
    transport.onSend = (msg, t) => {
      if (msg.method === "Target.getTargets") {
        t.emit({
          id: msg.id,
          result: {
            targetInfos: [
              {
                targetId: "iso-1",
                type: "page",
                title: "Iso Tab",
                url: "https://example.org",
                pid: 100,
              },
            ],
          },
        });
      }
    };

    const kill = vi.fn();
    const spawner = vi.fn(
      (_exe: string, _args: string[]): IsolatedProcessHandle => ({
        stdin: null,
        stdout: null,
        kill,
      }),
    );
    const createTempDir = vi.fn(async () => "/tmp/dia-mcp-test-ephemeral");
    const cleanupTempDir = vi.fn(async () => {});
    const sessionFactory = vi.fn(() => new CdpSession(transport));

    const driver = new DiaIsolatedCdpDriver({
      executablePath: "/Applications/Dia.app/Contents/MacOS/Dia",
      spawner,
      sessionFactory,
      createTempDir,
      cleanupTempDir,
      headless: true,
    });

    expect(driver.tier).toBe("cdp-isolated");
    expect(spawner).not.toHaveBeenCalled();

    const tabs = await driver.listTabs();
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.id).toBe("iso-1");
    expect(spawner).toHaveBeenCalledTimes(1);
    expect(spawner.mock.calls[0]?.[1]).toContain("--remote-debugging-pipe");
    expect(spawner.mock.calls[0]?.[1]).toContain("--user-data-dir=/tmp/dia-mcp-test-ephemeral");
    expect(driver.tempUserDataDir).toBe("/tmp/dia-mcp-test-ephemeral");

    await driver.close();
    expect(kill).toHaveBeenCalledWith("SIGTERM");
    expect(cleanupTempDir).toHaveBeenCalledWith("/tmp/dia-mcp-test-ephemeral");
    expect(driver.tempUserDataDir).toBeNull();
  });

  it("refuses to spawn when caller passes a /User Data directory", async () => {
    const spawner = vi.fn();
    const driver = new DiaIsolatedCdpDriver({
      userDataDir: "/Users/someone/Dia/User Data",
      spawner,
    });
    await expect(driver.listTabs()).rejects.toThrow("User Data");
    expect(spawner).not.toHaveBeenCalled();
  });
});

describe("DiaCdpLiveDriver", () => {
  function createDriverHarness() {
    const transport = new MockCdpTransport();
    const calls: Array<{ method: string; params?: Record<string, unknown>; sessionId?: string }> =
      [];

    transport.onSend = (msg, t) => {
      const id = msg.id as number;
      const method = msg.method as string;
      const params = msg.params as Record<string, unknown> | undefined;
      const sessionId = msg.sessionId as string | undefined;
      calls.push({ method, params, sessionId });

      switch (method) {
        case "Target.getTargets":
          t.emit({
            id,
            result: {
              targetInfos: [
                {
                  targetId: "tab-1",
                  type: "page",
                  title: "Home",
                  url: "https://example.com",
                  pid: 123,
                },
                {
                  targetId: "tab-sleep",
                  type: "page",
                  title: "Sleep",
                  url: "https://sleep.local",
                  pid: 0,
                },
                { targetId: "sw-1", type: "service_worker", pid: 123 },
              ],
            },
          });
          break;
        case "Target.createTarget":
          t.emit({ id, result: { targetId: "tab-new" } });
          break;
        case "Target.closeTarget":
          t.emit({ id, result: { success: true } });
          break;
        case "Target.attachToTarget":
          t.emit({ id, result: { sessionId: `sess-${String(params?.targetId)}` } });
          break;
        case "Runtime.enable":
        case "Network.enable":
        case "Page.navigate":
        case "Page.reload":
        case "Page.navigateToHistoryEntry":
        case "Input.dispatchMouseEvent":
        case "Input.insertText":
        case "Input.dispatchKeyEvent":
        case "DOM.focus":
        case "Emulation.setDeviceMetricsOverride":
        case "Emulation.clearDeviceMetricsOverride":
        case "Emulation.setEmulatedMedia":
        case "Emulation.setUserAgentOverride":
          t.emit({ id, sessionId, result: {} });
          break;
        case "Page.getNavigationHistory":
          t.emit({
            id,
            sessionId,
            result: {
              currentIndex: 1,
              entries: [
                { id: 10, url: "https://prev.example", title: "Prev" },
                { id: 11, url: "https://curr.example", title: "Curr" },
                { id: 12, url: "https://next.example", title: "Next" },
              ],
            },
          });
          break;
        case "Runtime.evaluate":
          if (String(params?.expression).includes("location.href")) {
            t.emit({
              id,
              sessionId,
              result: { result: { value: { url: "https://example.com/after", title: "After" } } },
            });
          } else if (String(params?.expression) === "throwErr()") {
            t.emit({
              id,
              sessionId,
              result: { exceptionDetails: { text: "ReferenceError: boom" } },
            });
          } else {
            t.emit({ id, sessionId, result: { result: { value: 42 } } });
          }
          break;
        case "Page.getFrameTree":
          t.emit({ id, sessionId, result: { frameTree: { frame: { id: "frame-1" } } } });
          break;
        case "Page.createIsolatedWorld":
          t.emit({ id, sessionId, result: { executionContextId: 77 } });
          break;
        case "Accessibility.getFullAXTree":
          t.emit({
            id,
            sessionId,
            result: {
              nodes: [
                {
                  nodeId: "1",
                  role: { value: "WebArea" },
                  name: { value: "Demo" },
                  childIds: ["2"],
                },
                {
                  nodeId: "2",
                  role: { value: "button" },
                  name: { value: "Submit" },
                  backendDOMNodeId: 55,
                  properties: [{ name: "disabled", value: { value: false } }],
                },
              ],
            },
          });
          break;
        case "Page.captureScreenshot":
          t.emit({ id, sessionId, result: { data: "BASE64DATA" } });
          break;
        case "DOM.getDocument":
          t.emit({ id, sessionId, result: { root: { nodeId: 1 } } });
          break;
        case "DOM.querySelector":
          t.emit({ id, sessionId, result: { nodeId: 9 } });
          break;
        case "DOM.getBoxModel":
          t.emit({
            id,
            sessionId,
            result: { model: { content: [10, 20, 50, 20, 50, 40, 10, 40] } },
          });
          break;
        case "Network.getResponseBody":
          t.emit({ id, sessionId, result: { body: '{"ok":true}', base64Encoded: false } });
          break;
      }
    };

    const session = new CdpSession(transport);
    const driver = new DiaCdpLiveDriver({ session, consoleBufferSize: 10, networkBufferSize: 10 });
    return { transport, calls, driver };
  }

  it("declares full CDP capabilities and handles tabs, navigation, AX tree, and screenshots", async () => {
    const { driver, calls } = createDriverHarness();
    expect(driver.tier).toBe("cdp-attach");
    for (const cap of [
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
    ] as const) {
      expect(driver.capabilities.has(cap)).toBe(true);
    }

    const profiles = await driver.listProfiles();
    expect(profiles).toEqual([{ name: "Default", index: 1, tabCount: 1 }]);

    const tabs = await driver.listTabs();
    expect(tabs.map((t) => t.id)).toEqual(["tab-1"]);

    const opened = await driver.openTab("https://example.org");
    expect(opened.id).toBe("tab-new");
    expect(opened.isFocused).toBe(false);
    const createCall = calls.find((c) => c.method === "Target.createTarget");
    expect(createCall?.params).toEqual({ url: "https://example.org", background: true });

    const nav = await driver.navigate("tab-1", { url: "https://example.com/after" });
    expect(nav).toEqual({ url: "https://example.com/after", title: "After" });

    await driver.navigate("tab-1", { action: "back" });
    expect(
      calls.some((c) => c.method === "Page.navigateToHistoryEntry" && c.params?.entryId === 10),
    ).toBe(true);

    const ax = await driver.captureAxTree("tab-1");
    expect(ax).toEqual([
      {
        nodeId: "1",
        role: "WebArea",
        name: "Demo",
        children: [
          {
            nodeId: "2",
            role: "button",
            name: "Submit",
            backendDOMNodeId: 55,
            disabled: false,
          },
        ],
      },
    ]);

    const shot = await driver.screenshot("tab-1", { format: "jpeg", quality: 80, fullPage: true });
    expect(shot).toEqual({ mimeType: "image/jpeg", base64: "BASE64DATA" });
    expect(calls.find((c) => c.method === "Page.captureScreenshot")?.params).toEqual({
      format: "jpeg",
      quality: 80,
      captureBeyondViewport: true,
    });

    await driver.closeTab("tab-1");
    expect(calls.some((c) => c.method === "Target.closeTarget")).toBe(true);
    await driver.close();
  });

  it("supports click, typeText, evaluateJs, and emulation without Browser.setWindowBounds", async () => {
    const { driver, calls } = createDriverHarness();

    await driver.click("tab-1", { selector: "button.submit" });
    const mousePressed = calls.find(
      (c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed",
    );
    expect(mousePressed?.params).toMatchObject({ x: 30, y: 30, button: "left" });

    await driver.click("tab-1", { uid: "backend-55" });
    await driver.typeText("tab-1", { selector: "input" }, "hello", {
      clearFirst: true,
      pressEnter: true,
    });
    expect(calls.some((c) => c.method === "DOM.focus")).toBe(true);
    expect(calls.some((c) => c.method === "Input.insertText" && c.params?.text === "hello")).toBe(
      true,
    );
    expect(
      calls.some(
        (c) =>
          c.method === "Input.dispatchKeyEvent" &&
          c.params?.type === "keyDown" &&
          c.params?.key === "Enter",
      ),
    ).toBe(true);

    const val = await driver.evaluateJs("tab-1", "21 * 2", { world: "isolated", timeoutMs: 5_000 });
    expect(val).toBe(42);
    expect(calls.some((c) => c.method === "Runtime.evaluate" && c.params?.contextId === 77)).toBe(
      true,
    );
    await expect(driver.evaluateJs("tab-1", "throwErr()")).rejects.toThrow("ReferenceError: boom");

    await driver.emulate("tab-1", {
      viewport: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      colorScheme: "dark",
      userAgent: "DiaTest/1.0",
    });
    expect(calls.some((c) => c.method === "Browser.setWindowBounds")).toBe(false);
    expect(calls.find((c) => c.method === "Emulation.setDeviceMetricsOverride")?.params).toEqual({
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    expect(calls.find((c) => c.method === "Emulation.setEmulatedMedia")?.params).toEqual({
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    });
    expect(calls.find((c) => c.method === "Emulation.setUserAgentOverride")?.params).toEqual({
      userAgent: "DiaTest/1.0",
    });

    await driver.emulate("tab-1", { reset: true });
    expect(calls.some((c) => c.method === "Emulation.clearDeviceMetricsOverride")).toBe(true);
  });

  it("captures console and network events in bounded ring buffers", async () => {
    const { driver, transport } = createDriverHarness();
    await driver.navigate("tab-1", { url: "https://example.com" });

    transport.emit({
      method: "Runtime.consoleAPICalled",
      sessionId: "sess-tab-1",
      params: {
        type: "warning",
        args: [{ value: "slow query" }],
        stackTrace: { callFrames: [{ url: "https://example.com/app.js", lineNumber: 12 }] },
      },
    });
    transport.emit({
      method: "Runtime.consoleAPICalled",
      sessionId: "sess-tab-1",
      params: {
        type: "warning",
        args: [{ value: "slow query" }],
        stackTrace: { callFrames: [{ url: "https://example.com/app.js", lineNumber: 12 }] },
      },
    });
    transport.emit({
      method: "Runtime.consoleAPICalled",
      sessionId: "sess-tab-1",
      params: {
        type: "error",
        args: [{ value: "fatal" }],
      },
    });

    const allConsole = await driver.listConsole("tab-1");
    expect(allConsole).toHaveLength(2);
    expect(allConsole[0]?.repeatCount).toBe(2);
    expect(allConsole[0]?.level).toBe("warn");
    expect(await driver.listConsole("tab-1", { levels: ["error"] })).toHaveLength(1);

    transport.emit({
      method: "Network.requestWillBeSent",
      sessionId: "sess-tab-1",
      params: {
        requestId: "r1",
        timestamp: 100,
        type: "XHR",
        request: {
          method: "GET",
          url: "https://example.com/api/ok",
          headers: { Accept: "application/json" },
        },
      },
    });
    transport.emit({
      method: "Network.responseReceived",
      sessionId: "sess-tab-1",
      params: {
        requestId: "r1",
        timestamp: 100.25,
        type: "XHR",
        response: {
          status: 200,
          encodedDataLength: 512,
          headers: { "content-type": "application/json" },
        },
      },
    });
    transport.emit({
      method: "Network.requestWillBeSent",
      sessionId: "sess-tab-1",
      params: {
        requestId: "r2",
        timestamp: 101,
        request: { method: "POST", url: "https://example.com/api/fail" },
      },
    });
    transport.emit({
      method: "Network.responseReceived",
      sessionId: "sess-tab-1",
      params: {
        requestId: "r2",
        timestamp: 101.1,
        response: { status: 500 },
      },
    });

    const netAll = await driver.listNetwork("tab-1");
    expect(netAll).toHaveLength(2);
    expect(netAll[0]?.durationMs).toBe(250);
    expect(await driver.listNetwork("tab-1", { statusFilter: "5xx" })).toEqual([
      expect.objectContaining({ reqId: "r2", status: 500, failed: true }),
    ]);

    const detail = await driver.inspectNetwork("tab-1", "r1");
    expect(detail?.responseBody).toBe('{"ok":true}');
    expect(detail?.requestHeaders).toEqual({ Accept: "application/json" });
    expect(await driver.inspectNetwork("tab-1", "missing")).toBeNull();
  });

  it("supports lazy connection via connectWs", async () => {
    const transport = new MockCdpTransport();
    transport.onSend = (msg, t) => {
      if (msg.method === "Target.getTargets") {
        t.emit({ id: msg.id, result: { targetInfos: [] } });
      }
    };
    const connectWs = vi.fn(async () => new CdpSession(transport));
    const driver = new DiaCdpLiveDriver({ connectWs });
    expect(connectWs).not.toHaveBeenCalled();
    expect(await driver.listTabs()).toEqual([]);
    expect(connectWs).toHaveBeenCalledTimes(1);
    await driver.close();
  });
});

describe("summarizePerfTrace", () => {
  it("extracts LCP, CLS (excluding recent input), FCP, and top 5 long tasks", () => {
    const summary = summarizePerfTrace([
      { name: "navigationStart", ts: 1_000_000 },
      { name: "firstContentfulPaint", ts: 1_450_000 },
      { name: "largestContentfulPaint::Candidate", ts: 2_100_000 },
      { name: "largestContentfulPaint::Candidate", ts: 2_800_000 },
      { name: "LayoutShift", args: { data: { score: 0.08, had_recent_input: false } } },
      { name: "LayoutShift", args: { data: { score: 0.5, had_recent_input: true } } },
      { name: "LayoutShift", args: { data: { score: 0.04, hadRecentInput: false } } },
      { name: "RunTask", dur: 20_000 },
      { name: "RunTask", dur: 60_000 },
      { name: "RunTask", dur: 120_000 },
      { name: "LongTask", dur: 85_000 },
      { name: "RunTask", dur: 200_000 },
      { name: "RunTask", dur: 55_000 },
      { name: "RunTask", dur: 150_000 },
    ]);

    expect(summary).toEqual({
      lcpMs: 1800,
      cls: 0.12,
      fcpMs: 450,
      longTaskCount: 6,
      topLongTasksMs: [200, 150, 120, 85, 60],
    });
  });

  it("returns null metrics for empty trace", () => {
    expect(summarizePerfTrace([])).toEqual({
      lcpMs: null,
      cls: null,
      fcpMs: null,
      longTaskCount: 0,
      topLongTasksMs: [],
    });
  });
});

describe("AppleScriptTabBackup", () => {
  it("skips pinned tabs, deduplicates by id and url, and preserves profile boundaries", () => {
    const backup = new AppleScriptTabBackup();
    const snap = backup.snapshot([
      makeTab({ id: "w1", url: "https://work.example/a", profile: "Work" }),
      makeTab({ id: "w2", url: "https://work.example/pinned", profile: "Work", isPinned: true }),
      makeTab({ id: "w3", url: "https://work.example/b", profile: "Work" }),
      makeTab({ id: "w4", url: "https://work.example/b", profile: "Work" }), // dup url in snapshot
      makeTab({ id: "w5", url: "https://work.example/c", profile: "Work" }),
      makeTab({ id: "p1", url: "https://work.example/a", profile: "Personal" }), // same url, different profile
      makeTab({ id: "w1", url: "https://personal.example/same-id", profile: "Personal" }), // same id, different profile
    ]);

    const currentTabs = [
      makeTab({ id: "w1", url: "https://other.example", profile: "Work" }), // matches w1 by id in Work
      makeTab({ id: "new-id", url: "https://work.example/c", profile: "Work" }), // matches w5 by url in Work
    ];

    const missing = backup.computeMissingToRestore(snap, currentTabs);
    expect(missing).toEqual([
      {
        id: "w3",
        url: "https://work.example/b",
        title: "Example",
        profile: "Work",
        isPinned: false,
        isFavorite: false,
      },
      {
        id: "p1",
        url: "https://work.example/a",
        title: "Example",
        profile: "Personal",
        isPinned: false,
        isFavorite: false,
      },
      {
        id: "w1",
        url: "https://personal.example/same-id",
        title: "Example",
        profile: "Personal",
        isPinned: false,
        isFavorite: false,
      },
    ]);
  });
});

describe("createLoopbackCdpConnector & retry-safe live driver", () => {
  function makeMockWsClass() {
    return class FakeWs implements WebSocketLike {
      readyState = 0;
      private readonly listeners = new Map<string, Array<(event?: unknown) => void>>();
      constructor(_url: string) {
        queueMicrotask(() => {
          this.readyState = 1;
          for (const fn of this.listeners.get("open") ?? []) fn();
        });
      }
      send(data: string): void {
        const msg = JSON.parse(data) as { id?: number; method?: string };
        if (msg.method === "Target.getTargets") {
          queueMicrotask(() => {
            for (const fn of this.listeners.get("message") ?? []) {
              fn({
                data: JSON.stringify({
                  id: msg.id,
                  result: { targetInfos: [{ targetId: "t1", type: "page", url: "about:blank" }] },
                }),
              });
            }
          });
        }
      }
      close(): void {
        this.readyState = 3;
        for (const fn of this.listeners.get("close") ?? []) fn();
      }
      addEventListener(type: string, listener: (event?: unknown) => void): void {
        const arr = this.listeners.get(type) ?? [];
        arr.push(listener);
        this.listeners.set(type, arr);
      }
    };
  }

  it("falls back from port 9222 to 9333 and connects via webSocketDebuggerUrl", async () => {
    const seenUrls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      seenUrls.push(url);
      if (url.includes(":9222")) {
        throw new Error("ECONNREFUSED");
      }
      return new Response(
        JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:9333/devtools/browser/abc" }),
        { status: 200 },
      );
    });

    const connect = createLoopbackCdpConnector({
      fetchImpl,
      WebSocketImpl: makeMockWsClass(),
      timeoutMs: 1_000,
    });
    const session = await connect();
    const res = await session.send<{ targetInfos: Array<{ targetId: string }> }>(
      "Target.getTargets",
    );
    expect(seenUrls).toEqual([
      "http://127.0.0.1:9222/json/version",
      "http://127.0.0.1:9333/json/version",
    ]);
    expect(res.targetInfos[0]?.targetId).toBe("t1");
    await session.close();
  });

  it("throws DRIVER_UNAVAILABLE when all candidate ports are offline", async () => {
    const connect = createLoopbackCdpConnector({
      fetchImpl: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
      timeoutMs: 500,
    });
    await expect(connect()).rejects.toMatchObject({ code: "DRIVER_UNAVAILABLE" });
  });

  it("retries connectWs after a transient initial failure", async () => {
    const transport = new MockCdpTransport();
    transport.onSend = (msg, t) => {
      if (msg.method === "Target.getTargets") {
        t.emit({
          id: msg.id,
          result: { targetInfos: [{ targetId: "ok-tab", type: "page", url: "https://ok.test" }] },
        });
      }
    };
    const connectWs = vi
      .fn<() => Promise<CdpSession>>()
      .mockRejectedValueOnce(new Error("temporary offline"))
      .mockResolvedValueOnce(new CdpSession(transport));

    const driver = new DiaCdpLiveDriver({ connectWs });
    await expect(driver.listTabs()).rejects.toThrow("temporary offline");
    const tabs = await driver.listTabs();
    expect(tabs.map((t) => t.id)).toEqual(["ok-tab"]);
    expect(connectWs).toHaveBeenCalledTimes(2);
    await driver.close();
  });
});

describe("TransportRouter dynamic registration", () => {
  it("registers, replaces, queries, and unregisters tiers in priority order", () => {
    const cdp = {
      tier: "cdp-attach" as const,
      capabilities: new Set(["tab_list", "snapshot"] as const),
      listProfiles: vi.fn(),
      listTabs: vi.fn(),
    };
    const isolated = {
      tier: "cdp-isolated" as const,
      capabilities: new Set(["tab_list", "snapshot"] as const),
      listProfiles: vi.fn(),
      listTabs: vi.fn(),
    };
    const router = new TransportRouter([cdp]);
    expect(router.hasTier("cdp-attach")).toBe(true);
    expect(router.hasTier("cdp-isolated")).toBe(false);

    router.registerDriver(isolated);
    expect(router.getActiveTiers()).toEqual(["cdp-isolated", "cdp-attach"]);
    expect(router.resolve("snapshot").tier).toBe("cdp-isolated");
    expect(router.getDriverByTier("cdp-isolated")).toBe(isolated);

    expect(router.unregisterTier("cdp-isolated")).toBe(true);
    expect(router.unregisterTier("cdp-isolated")).toBe(false);
    expect(router.resolve("snapshot").tier).toBe("cdp-attach");
  });
});
