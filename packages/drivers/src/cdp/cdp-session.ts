export interface RingBufferOptions<T> {
  maxSize?: number;
  dedupeKey?: (item: T) => string | undefined;
}

interface RingBufferSlot<T> {
  value: T;
  key?: string;
}

/**
 * Fixed-capacity ring buffer with optional consecutive duplicate collapsing.
 * When `dedupeKey` returns the same defined key as the most recent item, the
 * existing entry's `repeatCount` is incremented instead of appending a copy.
 */
export class RingBuffer<T> {
  readonly maxSize: number;
  private readonly dedupeKey?: (item: T) => string | undefined;
  private readonly slots: RingBufferSlot<T>[] = [];

  constructor(maxSize = 500, dedupeKey?: (item: T) => string | undefined) {
    if (!Number.isInteger(maxSize) || maxSize < 1) {
      throw new RangeError(`RingBuffer maxSize must be a positive integer, got ${maxSize}`);
    }
    this.maxSize = maxSize;
    this.dedupeKey = dedupeKey;
  }

  get length(): number {
    return this.slots.length;
  }

  push(item: T): void {
    const key = this.dedupeKey?.(item);
    const last = this.slots[this.slots.length - 1];

    if (last !== undefined && key !== undefined && last.key === key) {
      if (typeof last.value === "object" && last.value !== null) {
        const record = last.value as { repeatCount?: number };
        const nextCount = (record.repeatCount ?? 1) + 1;
        last.value = { ...last.value, repeatCount: nextCount };
      }
      return;
    }

    this.slots.push({ value: item, key });
    if (this.slots.length > this.maxSize) {
      this.slots.shift();
    }
  }

  toArray(): T[] {
    return this.slots.map((slot) => slot.value);
  }

  find(predicate: (item: T) => boolean): T | undefined {
    for (const slot of this.slots) {
      if (predicate(slot.value)) {
        return slot.value;
      }
    }
    return undefined;
  }

  filter(predicate: (item: T) => boolean): T[] {
    const result: T[] = [];
    for (const slot of this.slots) {
      if (predicate(slot.value)) {
        result.push(slot.value);
      }
    }
    return result;
  }

  clear(): void {
    this.slots.length = 0;
  }
}

export interface CdpTransport {
  send(raw: string): Promise<void>;
  onMessage(handler: (raw: string) => void): void;
  close(): Promise<void>;
}

/**
 * Chromium `--remote-debugging-pipe` transport using `\0`-delimited UTF-8 frames.
 * Handles split multi-byte chunks and coalesced frames cleanly.
 */
export class PipeCdpTransport implements CdpTransport {
  private readonly readable: NodeJS.ReadableStream;
  private readonly writable: NodeJS.WritableStream;
  private readonly handlers = new Set<(raw: string) => void>();
  private remainder: Buffer = Buffer.alloc(0);
  private closed = false;

  private readonly handleData = (chunk: Buffer | string): void => {
    if (this.closed) return;
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    this.remainder = this.remainder.length === 0 ? buf : Buffer.concat([this.remainder, buf]);

    let nulIndex = this.remainder.indexOf(0);
    while (nulIndex !== -1) {
      const frame = this.remainder.subarray(0, nulIndex);
      this.remainder = this.remainder.subarray(nulIndex + 1);
      if (frame.length > 0) {
        const text = frame.toString("utf8");
        for (const handler of this.handlers) {
          handler(text);
        }
      }
      nulIndex = this.remainder.indexOf(0);
    }
  };

  constructor(readable: NodeJS.ReadableStream, writable: NodeJS.WritableStream) {
    this.readable = readable;
    this.writable = writable;
    this.readable.on("data", this.handleData);
  }

  send(raw: string): Promise<void> {
    if (this.closed) {
      return Promise.reject(new Error("PipeCdpTransport is closed."));
    }
    const payload = Buffer.concat([Buffer.from(raw, "utf8"), Buffer.from([0])]);
    return new Promise<void>((resolve, reject) => {
      this.writable.write(payload, (err?: Error | null) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  onMessage(handler: (raw: string) => void): void {
    this.handlers.add(handler);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.readable.off("data", this.handleData);
    this.handlers.clear();
    this.remainder = Buffer.alloc(0);

    const endable = this.writable as { end?: () => void; writableEnded?: boolean };
    if (typeof endable.end === "function" && !endable.writableEnded) {
      endable.end();
    }
    const destroyable = this.readable as { destroy?: () => void; destroyed?: boolean };
    if (typeof destroyable.destroy === "function" && !destroyable.destroyed) {
      destroyable.destroy();
    }
  }
}

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void, options?: { once?: boolean }): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  addEventListener(type: "close", listener: () => void): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface WebSocketConnectOptions {
  WebSocketImpl?: WebSocketConstructor;
  timeoutMs?: number;
}

const WS_OPEN = 1;
const WS_CLOSED = 3;

function decodeWsMessage(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  return String(data);
}

function getDefaultWebSocketConstructor(): WebSocketConstructor {
  const ctor = (globalThis as unknown as { WebSocket?: WebSocketConstructor }).WebSocket;
  if (typeof ctor !== "function") {
    throw new Error("Global WebSocket constructor is unavailable in this Node.js runtime.");
  }
  return ctor;
}

/**
 * CDP transport backed by Node 20+/22+/24+ global `WebSocket` (or an injected
 * compatible constructor for testing).
 */
export class WebSocketCdpTransport implements CdpTransport {
  private readonly ws: WebSocketLike;
  private readonly handlers = new Set<(raw: string) => void>();
  private closed = false;

  constructor(ws: WebSocketLike) {
    this.ws = ws;
    this.ws.addEventListener("message", (event) => {
      if (this.closed) return;
      const raw = decodeWsMessage(event.data);
      for (const handler of this.handlers) {
        handler(raw);
      }
    });
    this.ws.addEventListener("close", () => {
      this.closed = true;
    });
  }

  static connect(
    url: string,
    options: WebSocketConnectOptions = {},
  ): Promise<WebSocketCdpTransport> {
    const WebSocketImpl = options.WebSocketImpl ?? getDefaultWebSocketConstructor();
    const timeoutMs = options.timeoutMs ?? 10_000;

    return new Promise<WebSocketCdpTransport>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocketImpl(url);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        ws.close();
        reject(new Error(`WebSocket connection to ${url} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      ws.addEventListener(
        "open",
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(new WebSocketCdpTransport(ws));
        },
        { once: true },
      );

      ws.addEventListener("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          err instanceof Error
            ? err
            : new Error(`WebSocket connection error for ${url}.`, { cause: err }),
        );
      });

      ws.addEventListener("close", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`WebSocket connection to ${url} closed before opening.`));
      });
    });
  }

  send(raw: string): Promise<void> {
    if (this.closed || this.ws.readyState !== WS_OPEN) {
      return Promise.reject(new Error("WebSocketCdpTransport is not open."));
    }
    try {
      this.ws.send(raw);
      return Promise.resolve();
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  onMessage(handler: (raw: string) => void): void {
    this.handlers.add(handler);
  }

  async close(): Promise<void> {
    if (this.closed || this.ws.readyState === WS_CLOSED) {
      this.closed = true;
      this.handlers.clear();
      return;
    }
    this.closed = true;
    this.handlers.clear();
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        resolve();
      };
      this.ws.addEventListener("close", finish);
      try {
        this.ws.close();
      } catch {
        finish();
      }
      if (this.ws.readyState === WS_CLOSED) {
        finish();
      }
    });
  }
}

export interface CdpErrorPayload {
  code: number;
  message: string;
  data?: unknown;
}

export class CdpProtocolError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(payload: CdpErrorPayload, method: string) {
    super(`CDP error in '${method}' (${payload.code}): ${payload.message}`);
    this.name = "CdpProtocolError";
    this.code = payload.code;
    this.data = payload.data;
  }
}

export type CdpEventHandler = (params: Record<string, unknown>, sessionId?: string) => void;

export interface CdpSessionOptions {
  sessionId?: string;
  defaultTimeoutMs?: number;
  onProtocolError?: (err: unknown, raw: string) => void;
}

interface PendingCall {
  method: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface RawCdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: CdpErrorPayload;
  sessionId?: string;
}

/**
 * Multiplexed Chrome DevTools Protocol JSON-RPC session with command correlation,
 * per-command timeouts, optional `sessionId` scoping, and event subscriptions.
 */
export class CdpSession {
  private readonly transport: CdpTransport;
  private readonly sessionId?: string;
  private readonly defaultTimeoutMs: number;
  private readonly onProtocolError?: (err: unknown, raw: string) => void;
  private readonly pending = new Map<number, PendingCall>();
  private readonly listeners = new Map<string, Set<CdpEventHandler>>();
  private nextId = 1;
  private closed = false;

  constructor(transport: CdpTransport, options: CdpSessionOptions = {}) {
    this.transport = transport;
    this.sessionId = options.sessionId;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
    this.onProtocolError = options.onProtocolError;
    this.transport.onMessage((raw) => this.handleRawMessage(raw));
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private handleRawMessage(raw: string): void {
    let msg: RawCdpMessage;
    try {
      msg = JSON.parse(raw) as RawCdpMessage;
    } catch (err) {
      this.onProtocolError?.(err, raw);
      return;
    }

    if (typeof msg.id === "number") {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(new CdpProtocolError(msg.error, pending.method));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (typeof msg.method === "string") {
      if (
        this.sessionId !== undefined &&
        msg.sessionId !== undefined &&
        msg.sessionId !== this.sessionId
      ) {
        return;
      }
      const set = this.listeners.get(msg.method);
      if (!set || set.size === 0) return;
      const params = msg.params ?? {};
      for (const handler of set) {
        handler(params, msg.sessionId);
      }
    }
  }

  send<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: { sessionId?: string; timeoutMs?: number },
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error(`CDP session closed before sending '${method}'.`));
    }

    const id = this.nextId++;
    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const effectiveSessionId = options?.sessionId ?? this.sessionId;

    const payload: Record<string, unknown> = { id, method };
    if (params !== undefined) {
      payload.params = params;
    }
    if (effectiveSessionId !== undefined) {
      payload.sessionId = effectiveSessionId;
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`CDP command '${method}' timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      this.pending.set(id, {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      this.transport.send(JSON.stringify(payload)).catch((err: unknown) => {
        const call = this.pending.get(id);
        if (!call) return;
        this.pending.delete(id);
        clearTimeout(call.timer);
        call.reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  on(method: string, handler: CdpEventHandler): () => void {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set<CdpEventHandler>();
      this.listeners.set(method, set);
    }
    set.add(handler);
    return () => {
      this.off(method, handler);
    };
  }

  off(method: string, handler: CdpEventHandler): void {
    const set = this.listeners.get(method);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) {
      this.listeners.delete(method);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    const err = new Error("CDP session closed.");
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(err);
    }
    this.pending.clear();
    this.listeners.clear();
    await this.transport.close();
  }
}

/**
 * Drops sleeping/unloaded targets (`pid === 0`) and non-page targets so eager
 * CDP domain initialization never hangs waiting on frozen Dia tabs.
 */
export function filterAliveTargets<T extends { pid?: number; type?: string }>(targets: T[]): T[] {
  return targets.filter((target) => {
    if ((target.type ?? "page") !== "page") {
      return false;
    }
    if (target.pid === 0) {
      return false;
    }
    return true;
  });
}
