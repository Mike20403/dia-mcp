import {
  type BrowserDriver,
  type Capability,
  type ConsoleEntry,
  DriverError,
  type EmulationOptions,
  type NetworkDetail,
  type NetworkEntry,
  type ProfileHandle,
  type RawAxNode,
  type TabHandle,
} from "../interface.js";
import type { CdpDiscoveryOptions, FetchLike } from "./cdp-discovery-driver.js";
import {
  CdpSession,
  RingBuffer,
  WebSocketCdpTransport,
  type WebSocketConstructor,
  filterAliveTargets,
} from "./cdp-session.js";

export interface PerfTraceSummary {
  lcpMs: number | null;
  cls: number | null;
  fcpMs: number | null;
  longTaskCount: number;
  topLongTasksMs: number[];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Extracts compact Core Web Vitals metrics from raw Chromium performance trace events.
 */
export function summarizePerfTrace(events: Array<Record<string, unknown>>): PerfTraceSummary {
  let navStartTs: number | null = null;
  for (const event of events) {
    const name = typeof event.name === "string" ? event.name : "";
    const ts = typeof event.ts === "number" ? event.ts : undefined;
    if (name === "navigationStart" && ts !== undefined) {
      if (navStartTs === null || ts < navStartTs) {
        navStartTs = ts;
      }
    }
  }

  let lcpMs: number | null = null;
  let fcpMs: number | null = null;
  let clsTotal = 0;
  let sawLayoutShift = false;
  const longTasksMs: number[] = [];

  for (const event of events) {
    const name = typeof event.name === "string" ? event.name : "";
    const ts = typeof event.ts === "number" ? event.ts : undefined;
    const dur = typeof event.dur === "number" ? event.dur : undefined;
    const args = asRecord(event.args);
    const data = asRecord(args?.data);

    if (name === "largestContentfulPaint::Candidate") {
      const candidateMs =
        typeof data?.renderTime === "number"
          ? data.renderTime
          : typeof data?.startTime === "number"
            ? data.startTime
            : ts !== undefined
              ? (ts - (navStartTs ?? 0)) / 1000
              : undefined;
      if (candidateMs !== undefined && candidateMs >= 0) {
        const rounded = roundMs(candidateMs);
        if (lcpMs === null || rounded >= lcpMs) {
          lcpMs = rounded;
        }
      }
      continue;
    }

    if (name === "firstContentfulPaint") {
      const candidateMs =
        typeof data?.startTime === "number"
          ? data.startTime
          : ts !== undefined
            ? (ts - (navStartTs ?? 0)) / 1000
            : undefined;
      if (candidateMs !== undefined && candidateMs >= 0) {
        const rounded = roundMs(candidateMs);
        if (fcpMs === null || rounded < fcpMs) {
          fcpMs = rounded;
        }
      }
      continue;
    }

    if (name === "LayoutShift") {
      sawLayoutShift = true;
      const hadRecentInput = data?.had_recent_input === true || data?.hadRecentInput === true;
      if (!hadRecentInput) {
        const score =
          typeof data?.score === "number"
            ? data.score
            : typeof args?.score === "number"
              ? args.score
              : 0;
        if (score > 0) {
          clsTotal += score;
        }
      }
      continue;
    }

    if (
      (name === "RunTask" || name === "LongTask" || name === "ThreadControllerImpl::RunTask") &&
      dur !== undefined &&
      dur >= 50_000
    ) {
      longTasksMs.push(roundMs(dur / 1000));
    }
  }

  longTasksMs.sort((a, b) => b - a);

  return {
    lcpMs,
    cls: sawLayoutShift ? Math.round(clsTotal * 1_000_000) / 1_000_000 : null,
    fcpMs,
    longTaskCount: longTasksMs.length,
    topLongTasksMs: longTasksMs.slice(0, 5),
  };
}

export const CDP_LIVE_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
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
]);

export interface DiaCdpLiveDriverOptions {
  session?: CdpSession;
  connectWs?: () => Promise<CdpSession>;
  consoleBufferSize?: number;
  networkBufferSize?: number;
  defaultTimeoutMs?: number;
  profileName?: string;
}

interface CdpTargetInfo {
  targetId: string;
  type?: string;
  title?: string;
  url?: string;
  pid?: number;
}

interface CdpAxValue {
  value?: unknown;
}

interface CdpAxProperty {
  name?: string;
  value?: CdpAxValue;
}

interface CdpAxNode {
  nodeId: string;
  role?: CdpAxValue;
  name?: CdpAxValue;
  value?: CdpAxValue;
  ignored?: boolean;
  backendDOMNodeId?: number;
  properties?: CdpAxProperty[];
  childIds?: string[];
}

interface NetworkRecord extends NetworkDetail {
  startTimestamp?: number;
}

function mapConsoleLevel(type: unknown): ConsoleEntry["level"] {
  switch (type) {
    case "error":
    case "assert":
      return "error";
    case "warning":
    case "warn":
      return "warn";
    case "info":
      return "info";
    case "debug":
      return "debug";
    default:
      return "log";
  }
}

function formatConsoleArg(arg: unknown): string {
  const rec = asRecord(arg);
  if (!rec) return String(arg);
  if ("value" in rec && rec.value !== undefined) {
    return typeof rec.value === "string" ? rec.value : JSON.stringify(rec.value);
  }
  if (typeof rec.description === "string") {
    return rec.description;
  }
  if (typeof rec.type === "string") {
    return `[${rec.type}]`;
  }
  return "";
}

function normalizeHeaders(raw: unknown): Record<string, string> | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec)) {
    out[k] = typeof v === "string" ? v : String(v);
  }
  return out;
}

function matchesStatusFilter(entry: NetworkEntry, filter: string): boolean {
  const normalized = filter.trim().toLowerCase();
  if (normalized.length === 0) return true;
  if (normalized === "failed") {
    return entry.failed === true || (entry.status !== undefined && entry.status >= 400);
  }
  if (/^[1-5]xx$/.test(normalized)) {
    const prefix = Number.parseInt(normalized[0] ?? "0", 10);
    return entry.status !== undefined && Math.floor(entry.status / 100) === prefix;
  }
  const exact = Number.parseInt(normalized, 10);
  if (Number.isInteger(exact)) {
    return entry.status === exact;
  }
  return true;
}

function parseBackendNodeId(uid: string): number | null {
  const match = /(\d+)$/.exec(uid.trim());
  if (!match || !match[1]) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function quadCenter(quad: number[]): { x: number; y: number } | null {
  if (quad.length < 8) return null;
  const x = ((quad[0] ?? 0) + (quad[2] ?? 0) + (quad[4] ?? 0) + (quad[6] ?? 0)) / 4;
  const y = ((quad[1] ?? 0) + (quad[3] ?? 0) + (quad[5] ?? 0) + (quad[7] ?? 0)) / 4;
  return { x, y };
}

function buildAxTree(flatNodes: CdpAxNode[]): RawAxNode[] {
  const byId = new Map<string, CdpAxNode>();
  const childSet = new Set<string>();

  for (const node of flatNodes) {
    byId.set(node.nodeId, node);
    for (const childId of node.childIds ?? []) {
      childSet.add(childId);
    }
  }

  const visited = new Set<string>();
  const convert = (node: CdpAxNode): RawAxNode => {
    visited.add(node.nodeId);
    const props = node.properties ?? [];
    const propBool = (name: string): boolean | undefined => {
      const found = props.find((p) => p.name === name);
      return typeof found?.value?.value === "boolean" ? found.value.value : undefined;
    };

    const result: RawAxNode = {
      nodeId: node.nodeId,
      role: typeof node.role?.value === "string" ? node.role.value : "unknown",
    };
    if (typeof node.name?.value === "string") result.name = node.name.value;
    if (node.value?.value !== undefined) result.value = String(node.value.value);
    if (node.ignored !== undefined) result.ignored = node.ignored;
    const hidden = propBool("hidden");
    if (hidden !== undefined) result.hidden = hidden;
    const disabled = propBool("disabled");
    if (disabled !== undefined) result.disabled = disabled;
    const focused = propBool("focused");
    if (focused !== undefined) result.focused = focused;
    if (node.backendDOMNodeId !== undefined) result.backendDOMNodeId = node.backendDOMNodeId;

    const children: RawAxNode[] = [];
    for (const childId of node.childIds ?? []) {
      if (visited.has(childId)) continue;
      const child = byId.get(childId);
      if (child) {
        children.push(convert(child));
      }
    }
    if (children.length > 0) {
      result.children = children;
    }
    return result;
  };

  const roots: RawAxNode[] = [];
  for (const node of flatNodes) {
    if (!childSet.has(node.nodeId) && !visited.has(node.nodeId)) {
      roots.push(convert(node));
    }
  }
  return roots;
}

export interface LoopbackCdpConnectorOptions extends CdpDiscoveryOptions {
  WebSocketImpl?: WebSocketConstructor;
}

const DEFAULT_CDP_PORTS = [9222, 9333] as const;

/**
 * Creates a lazy WebSocket CDP connector that probes loopback `/json/version`
 * endpoints and opens a `CdpSession` over `webSocketDebuggerUrl`.
 */
export function createLoopbackCdpConnector(
  options: LoopbackCdpConnectorOptions = {},
): () => Promise<CdpSession> {
  const host = options.host ?? process.env.DIA_CDP_HOST ?? "127.0.0.1";
  const envPort = Number.parseInt(process.env.DIA_CDP_PORT ?? "", 10);
  const candidatePorts =
    options.port !== undefined
      ? [options.port]
      : Number.isInteger(envPort) && envPort > 0
        ? [envPort]
        : [...DEFAULT_CDP_PORTS];
  const timeoutMs = options.timeoutMs ?? 3_000;
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));

  return async () => {
    const failures: string[] = [];

    for (const port of candidatePorts) {
      const endpoint = `http://${host}:${port}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(`${endpoint}/json/version`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          failures.push(`${endpoint} (HTTP ${res.status})`);
          continue;
        }
        const data = (await res.json()) as { webSocketDebuggerUrl?: unknown };
        const wsUrl =
          typeof data.webSocketDebuggerUrl === "string" ? data.webSocketDebuggerUrl : "";
        if (wsUrl.length === 0) {
          failures.push(`${endpoint} (missing webSocketDebuggerUrl)`);
          continue;
        }
        const transport = await WebSocketCdpTransport.connect(wsUrl, {
          WebSocketImpl: options.WebSocketImpl,
          timeoutMs,
        });
        return new CdpSession(transport);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failures.push(`${endpoint} (${msg})`);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new DriverError(
      "DRIVER_UNAVAILABLE",
      `No Dia CDP endpoint listening on ${candidatePorts.map((p) => `http://${host}:${p}`).join(", ")}. Attempts: ${failures.join("; ")}`,
      {
        suggestedAction:
          "Start Dia with --remote-debugging-port=9222, call dia_session_launch_isolated for a sandboxed Dia session, or attach the MV3 Companion Extension.",
      },
    );
  };
}

/**
 * Full WebSocket / pipe CDP driver (`tier: "cdp-attach"`) supporting tab lifecycle,
 * navigation, AX snapshots, screenshots, interaction, JS evaluation, bounded console/
 * network ring buffers, and safe device emulation (never `Browser.setWindowBounds`).
 */
export class DiaCdpLiveDriver implements BrowserDriver {
  readonly tier = "cdp-attach" as const;
  readonly capabilities: ReadonlySet<Capability> = CDP_LIVE_CAPABILITIES;

  private session: CdpSession | null;
  private readonly connectWs?: () => Promise<CdpSession>;
  private readonly consoleBufferSize: number;
  private readonly networkBufferSize: number;
  private readonly defaultTimeoutMs: number;
  private readonly profileName: string;

  private connectPromise: Promise<CdpSession> | null = null;
  private subscribedSession: CdpSession | null = null;
  private readonly unsubscribers: Array<() => void> = [];
  private readonly tabToSession = new Map<string, string>();
  private readonly sessionToTab = new Map<string, string>();
  private readonly consoleBuffers = new Map<string, RingBuffer<ConsoleEntry>>();
  private readonly networkBuffers = new Map<string, RingBuffer<NetworkRecord>>();
  private nextConsoleId = 1;
  private closed = false;

  constructor(options: DiaCdpLiveDriverOptions) {
    if (!options.session && !options.connectWs) {
      throw new DriverError(
        "DRIVER_UNAVAILABLE",
        "DiaCdpLiveDriver requires either an existing CdpSession or a connectWs factory.",
      );
    }
    this.session = options.session ?? null;
    this.connectWs = options.connectWs;
    this.consoleBufferSize = options.consoleBufferSize ?? 500;
    this.networkBufferSize = options.networkBufferSize ?? 500;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
    this.profileName = options.profileName ?? "Default";

    if (this.session) {
      this.subscribeToEvents(this.session);
    }
  }

  private getConsoleBuffer(tabId: string): RingBuffer<ConsoleEntry> {
    let buffer = this.consoleBuffers.get(tabId);
    if (!buffer) {
      buffer = new RingBuffer<ConsoleEntry>(
        this.consoleBufferSize,
        (entry) => `${entry.level}:${entry.text}:${entry.source ?? ""}:${entry.line ?? ""}`,
      );
      this.consoleBuffers.set(tabId, buffer);
    }
    return buffer;
  }

  private getNetworkBuffer(tabId: string): RingBuffer<NetworkRecord> {
    let buffer = this.networkBuffers.get(tabId);
    if (!buffer) {
      buffer = new RingBuffer<NetworkRecord>(this.networkBufferSize);
      this.networkBuffers.set(tabId, buffer);
    }
    return buffer;
  }

  private resolveEventTabId(sessionId?: string): string {
    if (sessionId !== undefined) {
      return this.sessionToTab.get(sessionId) ?? sessionId;
    }
    return "__default__";
  }

  private subscribeToEvents(session: CdpSession): void {
    if (this.subscribedSession === session) return;
    this.subscribedSession = session;

    this.unsubscribers.push(
      session.on("Runtime.consoleAPICalled", (params, sessionId) => {
        const tabId = this.resolveEventTabId(sessionId);
        const level = mapConsoleLevel(params.type);
        const args = Array.isArray(params.args) ? params.args : [];
        const text = args.map(formatConsoleArg).join(" ");
        const stackTrace = asRecord(params.stackTrace);
        const callFrames = Array.isArray(stackTrace?.callFrames) ? stackTrace.callFrames : [];
        const topFrame = asRecord(callFrames[0]);
        const entry: ConsoleEntry = {
          id: this.nextConsoleId++,
          ts:
            typeof params.timestamp === "number"
              ? new Date(params.timestamp).toISOString()
              : new Date().toISOString(),
          level,
          text,
        };
        if (typeof topFrame?.url === "string") entry.source = topFrame.url;
        if (typeof topFrame?.lineNumber === "number") entry.line = topFrame.lineNumber;
        this.getConsoleBuffer(tabId).push(entry);
      }),
    );

    this.unsubscribers.push(
      session.on("Network.requestWillBeSent", (params, sessionId) => {
        const reqId = typeof params.requestId === "string" ? params.requestId : undefined;
        const req = asRecord(params.request);
        if (!reqId || !req) return;
        const tabId = this.resolveEventTabId(sessionId);
        const record: NetworkRecord = {
          reqId,
          method: typeof req.method === "string" ? req.method : "GET",
          url: typeof req.url === "string" ? req.url : "",
          startTimestamp: typeof params.timestamp === "number" ? params.timestamp : undefined,
        };
        if (typeof params.type === "string") record.resourceType = params.type;
        const reqHeaders = normalizeHeaders(req.headers);
        if (reqHeaders) record.requestHeaders = reqHeaders;
        if (typeof req.postData === "string") record.requestBody = req.postData;
        this.getNetworkBuffer(tabId).push(record);
      }),
    );

    this.unsubscribers.push(
      session.on("Network.responseReceived", (params, sessionId) => {
        const reqId = typeof params.requestId === "string" ? params.requestId : undefined;
        const res = asRecord(params.response);
        if (!reqId || !res) return;
        const tabId = this.resolveEventTabId(sessionId);
        const existing = this.getNetworkBuffer(tabId).find((entry) => entry.reqId === reqId);
        const status = typeof res.status === "number" ? res.status : undefined;
        const responseHeaders = normalizeHeaders(res.headers);
        const sizeBytes =
          typeof res.encodedDataLength === "number" ? res.encodedDataLength : undefined;
        const ts = typeof params.timestamp === "number" ? params.timestamp : undefined;

        if (existing) {
          if (status !== undefined) {
            existing.status = status;
            if (status >= 400) existing.failed = true;
          }
          if (typeof params.type === "string" && !existing.resourceType) {
            existing.resourceType = params.type;
          }
          if (responseHeaders) existing.responseHeaders = responseHeaders;
          if (sizeBytes !== undefined) existing.sizeBytes = sizeBytes;
          if (ts !== undefined && existing.startTimestamp !== undefined) {
            existing.durationMs = roundMs(Math.max(0, (ts - existing.startTimestamp) * 1000));
          }
        } else {
          const fallback: NetworkRecord = {
            reqId,
            method: "GET",
            url: typeof res.url === "string" ? res.url : "",
          };
          if (status !== undefined) {
            fallback.status = status;
            if (status >= 400) fallback.failed = true;
          }
          if (typeof params.type === "string") fallback.resourceType = params.type;
          if (responseHeaders) fallback.responseHeaders = responseHeaders;
          if (sizeBytes !== undefined) fallback.sizeBytes = sizeBytes;
          this.getNetworkBuffer(tabId).push(fallback);
        }
      }),
    );

    this.unsubscribers.push(
      session.on("Network.loadingFailed", (params, sessionId) => {
        const reqId = typeof params.requestId === "string" ? params.requestId : undefined;
        if (!reqId) return;
        const tabId = this.resolveEventTabId(sessionId);
        const existing = this.getNetworkBuffer(tabId).find((entry) => entry.reqId === reqId);
        if (existing) {
          existing.failed = true;
        }
      }),
    );
  }

  private async ensureSession(): Promise<CdpSession> {
    if (this.closed) {
      throw new DriverError("DRIVER_UNAVAILABLE", "DiaCdpLiveDriver has been closed.");
    }
    if (this.session) {
      return this.session;
    }
    if (!this.connectWs) {
      throw new DriverError("DRIVER_UNAVAILABLE", "No CdpSession or connectWs factory configured.");
    }
    if (!this.connectPromise) {
      this.connectPromise = this.connectWs()
        .then((session) => {
          this.session = session;
          this.subscribeToEvents(session);
          return session;
        })
        .catch((err) => {
          this.connectPromise = null;
          throw err;
        });
    }
    return this.connectPromise;
  }

  private async ensureTabSession(
    tabId: string,
  ): Promise<{ session: CdpSession; sessionId: string }> {
    const session = await this.ensureSession();
    const cached = this.tabToSession.get(tabId);
    if (cached !== undefined) {
      return { session, sessionId: cached };
    }

    const res = await session.send<{ sessionId?: string }>("Target.attachToTarget", {
      targetId: tabId,
      flatten: true,
    });
    const sessionId = res?.sessionId;
    if (!sessionId) {
      throw new DriverError(
        "DRIVER_UNAVAILABLE",
        `Target.attachToTarget returned no sessionId for tab '${tabId}'.`,
      );
    }

    this.tabToSession.set(tabId, sessionId);
    this.sessionToTab.set(sessionId, tabId);

    await Promise.all([
      session.send("Runtime.enable", undefined, { sessionId }).catch(() => {}),
      session.send("Network.enable", undefined, { sessionId }).catch(() => {}),
    ]);

    return { session, sessionId };
  }

  async listProfiles(): Promise<ProfileHandle[]> {
    const tabs = await this.listTabs();
    return [{ name: this.profileName, index: 1, tabCount: tabs.length }];
  }

  async listTabs(profile?: string): Promise<TabHandle[]> {
    const session = await this.ensureSession();
    const res = await session.send<{ targetInfos?: CdpTargetInfo[] }>("Target.getTargets");
    const alive = filterAliveTargets(res?.targetInfos ?? []);
    const profileName = profile || this.profileName;

    return alive.map((target) => ({
      id: target.targetId,
      title: target.title ?? "",
      url: target.url ?? "",
      profile: profileName,
      loading: false,
      isFavorite: false,
      isPinned: false,
      isFocused: false,
    }));
  }

  async openTab(
    url: string,
    options?: { background?: boolean; profile?: string },
  ): Promise<TabHandle> {
    const session = await this.ensureSession();
    const background = options?.background ?? true;
    const res = await session.send<{ targetId: string }>("Target.createTarget", {
      url,
      background,
    });
    return {
      id: res.targetId,
      title: "",
      url,
      profile: options?.profile || this.profileName,
      loading: true,
      isFavorite: false,
      isPinned: false,
      isFocused: !background,
    };
  }

  async closeTab(tabId: string): Promise<void> {
    const session = await this.ensureSession();
    await session.send("Target.closeTarget", { targetId: tabId });
    const sessionId = this.tabToSession.get(tabId);
    if (sessionId !== undefined) {
      this.tabToSession.delete(tabId);
      this.sessionToTab.delete(sessionId);
    }
    this.consoleBuffers.delete(tabId);
    this.networkBuffers.delete(tabId);
  }

  async navigate(
    tabId: string,
    options: { url?: string; action?: "goto" | "back" | "forward" | "reload" },
  ): Promise<{ url: string; title: string }> {
    const { session, sessionId } = await this.ensureTabSession(tabId);
    const action = options.action ?? "goto";

    if (action === "goto") {
      if (!options.url) {
        throw new DriverError("DRIVER_UNAVAILABLE", "navigate('goto') requires a url.");
      }
      await session.send("Page.navigate", { url: options.url }, { sessionId });
    } else if (action === "reload") {
      await session.send("Page.reload", {}, { sessionId });
    } else {
      const history = await session.send<{
        currentIndex?: number;
        entries?: Array<{ id: number; url?: string; title?: string }>;
      }>("Page.getNavigationHistory", {}, { sessionId });
      const entries = history?.entries ?? [];
      const currentIndex = history?.currentIndex ?? -1;
      const targetIndex = action === "back" ? currentIndex - 1 : currentIndex + 1;
      const entry = entries[targetIndex];
      if (!entry) {
        throw new DriverError(
          "DRIVER_UNAVAILABLE",
          `Cannot navigate ${action} from history index ${currentIndex}.`,
        );
      }
      await session.send("Page.navigateToHistoryEntry", { entryId: entry.id }, { sessionId });
    }

    const meta = await session
      .send<{ result?: { value?: { url?: string; title?: string } } }>(
        "Runtime.evaluate",
        {
          expression: "({ url: location.href, title: document.title })",
          returnByValue: true,
        },
        { sessionId },
      )
      .catch(() => null);

    return {
      url: meta?.result?.value?.url ?? options.url ?? "",
      title: meta?.result?.value?.title ?? "",
    };
  }

  async captureAxTree(tabId: string): Promise<RawAxNode[]> {
    const { session, sessionId } = await this.ensureTabSession(tabId);
    const res = await session.send<{ nodes?: CdpAxNode[] }>(
      "Accessibility.getFullAXTree",
      {},
      { sessionId },
    );
    return buildAxTree(res?.nodes ?? []);
  }

  async screenshot(
    tabId: string,
    options?: { format?: "png" | "jpeg" | "webp"; quality?: number; fullPage?: boolean },
  ): Promise<{ mimeType: string; base64: string; redactedRects?: number }> {
    const { session, sessionId } = await this.ensureTabSession(tabId);
    const format = options?.format ?? "png";
    const params: Record<string, unknown> = { format };
    if (options?.quality !== undefined && (format === "jpeg" || format === "webp")) {
      params.quality = options.quality;
    }
    if (options?.fullPage) {
      params.captureBeyondViewport = true;
    }
    const res = await session.send<{ data: string }>("Page.captureScreenshot", params, {
      sessionId,
    });
    return {
      mimeType: `image/${format}`,
      base64: res.data,
    };
  }

  private async resolveNodeId(
    session: CdpSession,
    sessionId: string,
    target: { uid?: string; selector?: string },
  ): Promise<{ nodeId?: number; backendNodeId?: number }> {
    if (target.selector) {
      const doc = await session.send<{ root?: { nodeId: number } }>(
        "DOM.getDocument",
        { depth: 0 },
        { sessionId },
      );
      const rootNodeId = doc?.root?.nodeId;
      if (rootNodeId === undefined) {
        throw new DriverError("DRIVER_UNAVAILABLE", "DOM.getDocument returned no root nodeId.");
      }
      const found = await session.send<{ nodeId?: number }>(
        "DOM.querySelector",
        { nodeId: rootNodeId, selector: target.selector },
        { sessionId },
      );
      if (!found?.nodeId) {
        throw new DriverError(
          "DRIVER_UNAVAILABLE",
          `No element matched selector '${target.selector}'.`,
        );
      }
      return { nodeId: found.nodeId };
    }

    if (target.uid) {
      const backendNodeId = parseBackendNodeId(target.uid);
      if (backendNodeId === null) {
        throw new DriverError("DRIVER_UNAVAILABLE", `Invalid element uid '${target.uid}'.`);
      }
      return { backendNodeId };
    }

    throw new DriverError("DRIVER_UNAVAILABLE", "Target must specify selector, uid, or x/y.");
  }

  async click(
    tabId: string,
    target: { uid?: string; selector?: string; x?: number; y?: number },
  ): Promise<void> {
    const { session, sessionId } = await this.ensureTabSession(tabId);
    let x: number;
    let y: number;

    if (target.x !== undefined && target.y !== undefined) {
      x = target.x;
      y = target.y;
    } else {
      const resolved = await this.resolveNodeId(session, sessionId, target);
      const box = await session.send<{ model?: { content?: number[] } }>(
        "DOM.getBoxModel",
        resolved,
        { sessionId },
      );
      const center = quadCenter(box?.model?.content ?? []);
      if (!center) {
        throw new DriverError("DRIVER_UNAVAILABLE", "Element has no clickable box model.");
      }
      x = center.x;
      y = center.y;
    }

    await session.send(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x, y, button: "left", clickCount: 1 },
      { sessionId },
    );
    await session.send(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", x, y, button: "left", clickCount: 1 },
      { sessionId },
    );
  }

  async typeText(
    tabId: string,
    target: { uid?: string; selector?: string },
    text: string,
    options?: { clearFirst?: boolean; pressEnter?: boolean },
  ): Promise<void> {
    const { session, sessionId } = await this.ensureTabSession(tabId);
    const resolved = await this.resolveNodeId(session, sessionId, target);
    await session.send("DOM.focus", resolved, { sessionId });

    if (options?.clearFirst) {
      await session.send(
        "Runtime.evaluate",
        {
          expression:
            '(() => { const el = document.activeElement; if (el && "value" in el) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); } })()',
        },
        { sessionId },
      );
    }

    await session.send("Input.insertText", { text }, { sessionId });

    if (options?.pressEnter) {
      await session.send(
        "Input.dispatchKeyEvent",
        {
          type: "keyDown",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          text: "\r",
        },
        { sessionId },
      );
      await session.send(
        "Input.dispatchKeyEvent",
        {
          type: "keyUp",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        },
        { sessionId },
      );
    }
  }

  async evaluateJs(
    tabId: string,
    expression: string,
    options?: { world?: "main" | "isolated"; timeoutMs?: number },
  ): Promise<unknown> {
    const { session, sessionId } = await this.ensureTabSession(tabId);
    const params: Record<string, unknown> = {
      expression,
      returnByValue: true,
      awaitPromise: true,
    };

    if (options?.world === "isolated") {
      const tree = await session.send<{ frameTree?: { frame?: { id?: string } } }>(
        "Page.getFrameTree",
        {},
        { sessionId },
      );
      const frameId = tree?.frameTree?.frame?.id;
      if (!frameId) {
        throw new DriverError(
          "DRIVER_UNAVAILABLE",
          "Page.getFrameTree returned no main frame id for isolated world.",
        );
      }
      const world = await session.send<{ executionContextId: number }>(
        "Page.createIsolatedWorld",
        { frameId, worldName: "dia-mcp-isolated" },
        { sessionId },
      );
      params.contextId = world.executionContextId;
    }

    const res = await session.send<{
      result?: { value?: unknown; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", params, {
      sessionId,
      timeoutMs: options?.timeoutMs ?? this.defaultTimeoutMs,
    });

    if (res?.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ??
        res.exceptionDetails.text ??
        "Unknown JavaScript evaluation error.";
      throw new Error(detail);
    }

    return res?.result?.value;
  }

  async listConsole(
    tabId: string,
    options?: { levels?: string[]; limit?: number },
  ): Promise<ConsoleEntry[]> {
    const buffer = this.consoleBuffers.get(tabId);
    if (!buffer) return [];
    let entries = buffer.toArray();
    if (options?.levels && options.levels.length > 0) {
      const allowed = new Set(options.levels.map((level) => level.toLowerCase()));
      entries = entries.filter((entry) => allowed.has(entry.level));
    }
    if (options?.limit !== undefined && options.limit >= 0) {
      entries = entries.slice(-options.limit);
    }
    return entries;
  }

  async listNetwork(
    tabId: string,
    options?: { limit?: number; statusFilter?: string },
  ): Promise<NetworkEntry[]> {
    const buffer = this.networkBuffers.get(tabId);
    if (!buffer) return [];
    let entries: NetworkEntry[] = buffer.toArray().map((rec) => {
      const entry: NetworkEntry = {
        reqId: rec.reqId,
        method: rec.method,
        url: rec.url,
      };
      if (rec.status !== undefined) entry.status = rec.status;
      if (rec.resourceType !== undefined) entry.resourceType = rec.resourceType;
      if (rec.durationMs !== undefined) entry.durationMs = rec.durationMs;
      if (rec.sizeBytes !== undefined) entry.sizeBytes = rec.sizeBytes;
      if (rec.failed !== undefined) entry.failed = rec.failed;
      return entry;
    });

    if (options?.statusFilter) {
      entries = entries.filter((entry) => matchesStatusFilter(entry, options.statusFilter ?? ""));
    }
    if (options?.limit !== undefined && options.limit >= 0) {
      entries = entries.slice(-options.limit);
    }
    return entries;
  }

  async inspectNetwork(tabId: string, reqId: string): Promise<NetworkDetail | null> {
    const buffer = this.networkBuffers.get(tabId);
    const record = buffer?.find((entry) => entry.reqId === reqId);
    if (!record) return null;

    const detail: NetworkDetail = {
      reqId: record.reqId,
      method: record.method,
      url: record.url,
    };
    if (record.status !== undefined) detail.status = record.status;
    if (record.resourceType !== undefined) detail.resourceType = record.resourceType;
    if (record.durationMs !== undefined) detail.durationMs = record.durationMs;
    if (record.sizeBytes !== undefined) detail.sizeBytes = record.sizeBytes;
    if (record.failed !== undefined) detail.failed = record.failed;
    if (record.requestHeaders) detail.requestHeaders = { ...record.requestHeaders };
    if (record.responseHeaders) detail.responseHeaders = { ...record.responseHeaders };
    if (record.requestBody !== undefined) detail.requestBody = record.requestBody;
    if (record.responseBody !== undefined) detail.responseBody = record.responseBody;

    const sessionId = this.tabToSession.get(tabId);
    if (detail.responseBody === undefined && sessionId !== undefined && this.session) {
      const bodyRes = await this.session
        .send<{ body?: string; base64Encoded?: boolean }>(
          "Network.getResponseBody",
          { requestId: reqId },
          { sessionId },
        )
        .catch(() => null);
      if (typeof bodyRes?.body === "string") {
        detail.responseBody = bodyRes.body;
      }
    }

    return detail;
  }

  /**
   * Applies viewport, color scheme, and user agent overrides via `Emulation.*`.
   * Intentionally never calls `Browser.setWindowBounds` (unsupported on Dia).
   */
  async emulate(tabId: string, options: EmulationOptions): Promise<void> {
    const { session, sessionId } = await this.ensureTabSession(tabId);

    if (options.reset) {
      await session.send("Emulation.clearDeviceMetricsOverride", {}, { sessionId });
      await session.send("Emulation.setEmulatedMedia", { features: [] }, { sessionId });
      await session.send("Emulation.setUserAgentOverride", { userAgent: "" }, { sessionId });
      return;
    }

    if (options.viewport) {
      await session.send(
        "Emulation.setDeviceMetricsOverride",
        {
          width: options.viewport.width,
          height: options.viewport.height,
          deviceScaleFactor: options.viewport.deviceScaleFactor ?? 1,
          mobile: options.viewport.mobile ?? false,
        },
        { sessionId },
      );
    }

    if (options.colorScheme) {
      await session.send(
        "Emulation.setEmulatedMedia",
        {
          features: [
            {
              name: "prefers-color-scheme",
              value: options.colorScheme === "no-preference" ? "" : options.colorScheme,
            },
          ],
        },
        { sessionId },
      );
    }

    if (options.userAgent !== undefined) {
      await session.send(
        "Emulation.setUserAgentOverride",
        { userAgent: options.userAgent },
        { sessionId },
      );
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    this.subscribedSession = null;
    this.tabToSession.clear();
    this.sessionToTab.clear();
    this.consoleBuffers.clear();
    this.networkBuffers.clear();

    const session = this.session;
    this.session = null;
    this.connectPromise = null;
    if (session) {
      await session.close();
    }
  }
}
