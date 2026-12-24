import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, unlink } from "node:fs/promises";
import net from "node:net";
import { dirname } from "node:path";
import { FrameDecoder, MAX_IPC_MESSAGE_BYTES, encodeFrame } from "./framing.js";

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 5_000;
const DEFAULT_CALL_TIMEOUT_MS = 30_000;

export type RpcHandler = (method: string, params: unknown) => Promise<unknown> | unknown;

interface RpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

interface RpcSuccessResponse {
  jsonrpc: "2.0";
  id: number;
  result: unknown;
}

interface RpcErrorResponse {
  jsonrpc: "2.0";
  id: number;
  error: {
    code: number;
    message: string;
  };
}

interface HandshakeChallenge {
  type: "handshake_challenge";
  nonce: string;
}

interface HandshakeResponse {
  type: "handshake_response";
  signature: string;
}

interface HandshakeOk {
  type: "handshake_ok";
}

interface HandshakeError {
  type: "handshake_error";
  error: string;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
  socket?: net.Socket;
}

export interface LocalIpcServerOptions {
  address: string;
  secret: string;
  handshakeTimeoutMs?: number;
  idleTimeoutMs?: number;
  onIdle?: () => void;
  onRequest?: RpcHandler;
  onClientAuthenticated?: () => void;
  onClientDisconnected?: () => void;
  maxFrameBytes?: number;
  defaultCallTimeoutMs?: number;
}

export interface LocalIpcClientOptions {
  address: string;
  secret: string;
  handshakeTimeoutMs?: number;
  idleTimeoutMs?: number;
  onIdle?: () => void;
  onRequest?: RpcHandler;
  maxFrameBytes?: number;
  defaultCallTimeoutMs?: number;
}

export function createPairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function signHandshake(secret: string, nonce: string): string {
  return createHmac("sha256", secret).update(nonce, "utf8").digest("hex");
}

export function verifyHandshake(secret: string, nonce: string, signature: string): boolean {
  if (typeof signature !== "string" || signature.length === 0) {
    return false;
  }
  const expected = signHandshake(secret, nonce);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");
  if (expectedBuf.byteLength !== actualBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

function isNamedPipeAddress(address: string): boolean {
  return address.startsWith("\\\\.\\pipe\\");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRpcRequest(msg: unknown): msg is RpcRequest {
  return (
    isRecord(msg) &&
    msg.jsonrpc === "2.0" &&
    typeof msg.id === "number" &&
    typeof msg.method === "string"
  );
}

function isRpcResponse(msg: unknown): msg is RpcSuccessResponse | RpcErrorResponse {
  return (
    isRecord(msg) &&
    msg.jsonrpc === "2.0" &&
    typeof msg.id === "number" &&
    ("result" in msg || "error" in msg)
  );
}

async function unlinkIfExists(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
}

export class LocalIpcServer {
  private readonly address: string;
  private readonly secret: string;
  private readonly handshakeTimeoutMs: number;
  private readonly idleTimeoutMs: number | undefined;
  private readonly onIdle: (() => void) | undefined;
  private readonly onRequest: RpcHandler | undefined;
  private readonly onClientAuthenticated: (() => void) | undefined;
  private readonly onClientDisconnected: (() => void) | undefined;
  private readonly maxFrameBytes: number;
  private readonly defaultCallTimeoutMs: number;

  private server: net.Server | null = null;
  private readonly allSockets = new Set<net.Socket>();
  private readonly authenticatedSockets: net.Socket[] = [];
  private readonly pendingCalls = new Map<number, PendingCall>();
  private nextCallId = 1;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(options: LocalIpcServerOptions) {
    this.address = options.address;
    this.secret = options.secret;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.idleTimeoutMs = options.idleTimeoutMs;
    this.onIdle = options.onIdle;
    this.onRequest = options.onRequest;
    this.onClientAuthenticated = options.onClientAuthenticated;
    this.onClientDisconnected = options.onClientDisconnected;
    this.maxFrameBytes = options.maxFrameBytes ?? MAX_IPC_MESSAGE_BYTES;
    this.defaultCallTimeoutMs = options.defaultCallTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  }

  get listening(): boolean {
    return this.server?.listening ?? false;
  }

  get authenticatedClientCount(): number {
    return this.authenticatedSockets.length;
  }

  async start(): Promise<void> {
    if (this.server) {
      throw new Error("LocalIpcServer is already started.");
    }

    if (!isNamedPipeAddress(this.address)) {
      await mkdir(dirname(this.address), { recursive: true, mode: 0o700 });
      await unlinkIfExists(this.address);
    }

    const server = net.createServer((socket) => {
      this.handleConnection(socket);
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.removeListener("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(this.address);
    });

    if (!isNamedPipeAddress(this.address)) {
      await chmod(this.address, 0o600);
    }

    this.server = server;
    this.resetIdleTimer();
  }

  async call<T = unknown>(
    method: string,
    params?: unknown,
    timeoutMs: number = this.defaultCallTimeoutMs,
  ): Promise<T> {
    const socket = this.authenticatedSockets[this.authenticatedSockets.length - 1];
    if (!socket || socket.destroyed) {
      throw new Error("No authenticated IPC client connected.");
    }

    this.resetIdleTimer();
    const id = this.nextCallId++;
    const request: RpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(id);
        reject(new Error(`IPC RPC call "${method}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      timer.unref?.();

      this.pendingCalls.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
        socket,
      });

      try {
        socket.write(encodeFrame(request, this.maxFrameBytes));
      } catch (err) {
        clearTimeout(timer);
        this.pendingCalls.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async close(): Promise<void> {
    this.clearIdleTimer();

    for (const [id, pending] of this.pendingCalls) {
      clearTimeout(pending.timer);
      pending.reject(new Error("LocalIpcServer closed."));
      this.pendingCalls.delete(id);
    }

    for (const socket of this.allSockets) {
      socket.destroy();
    }
    this.allSockets.clear();
    this.authenticatedSockets.length = 0;

    if (this.server) {
      const server = this.server;
      this.server = null;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }

    if (!isNamedPipeAddress(this.address)) {
      await unlinkIfExists(this.address);
    }
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    if (this.idleTimeoutMs === undefined || this.idleTimeoutMs <= 0) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.onIdle?.();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private handleConnection(socket: net.Socket): void {
    this.allSockets.add(socket);

    const decoder = new FrameDecoder(this.maxFrameBytes);
    const nonce = randomBytes(32).toString("hex");
    let authenticated = false;

    const handshakeTimer = setTimeout(() => {
      if (!authenticated) {
        this.sendSafe(socket, {
          type: "handshake_error",
          error: "Handshake timed out.",
        } satisfies HandshakeError);
        socket.destroy();
      }
    }, this.handshakeTimeoutMs);
    handshakeTimer.unref?.();

    const cleanup = () => {
      clearTimeout(handshakeTimer);
      this.allSockets.delete(socket);
      const authIdx = this.authenticatedSockets.indexOf(socket);
      if (authIdx !== -1) {
        this.authenticatedSockets.splice(authIdx, 1);
        this.onClientDisconnected?.();
      }
      for (const [id, pending] of this.pendingCalls) {
        if (pending.socket === socket) {
          clearTimeout(pending.timer);
          pending.reject(new Error("IPC client disconnected."));
          this.pendingCalls.delete(id);
        }
      }
    };

    socket.on("close", cleanup);
    socket.on("error", () => {
      // Close event handles cleanup; suppress unhandled socket errors.
    });

    socket.on("data", (chunk: Buffer) => {
      let messages: unknown[];
      try {
        messages = decoder.push(chunk);
      } catch {
        socket.destroy();
        return;
      }

      for (const msg of messages) {
        if (!authenticated) {
          clearTimeout(handshakeTimer);
          if (
            !isRecord(msg) ||
            msg.type !== "handshake_response" ||
            typeof msg.signature !== "string" ||
            !verifyHandshake(this.secret, nonce, msg.signature)
          ) {
            this.sendSafe(socket, {
              type: "handshake_error",
              error: "Invalid handshake signature.",
            } satisfies HandshakeError);
            socket.end();
            socket.destroySoon();
            return;
          }

          authenticated = true;
          this.authenticatedSockets.push(socket);
          this.resetIdleTimer();
          this.sendSafe(socket, { type: "handshake_ok" } satisfies HandshakeOk);
          this.onClientAuthenticated?.();
          continue;
        }

        this.resetIdleTimer();
        this.handleAuthenticatedMessage(socket, msg);
      }
    });

    this.sendSafe(socket, {
      type: "handshake_challenge",
      nonce,
    } satisfies HandshakeChallenge);
  }

  private handleAuthenticatedMessage(socket: net.Socket, msg: unknown): void {
    if (isRpcResponse(msg)) {
      const pending = this.pendingCalls.get(msg.id);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pendingCalls.delete(msg.id);
      if ("error" in msg) {
        pending.reject(new Error(msg.error.message));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (isRpcRequest(msg)) {
      void this.dispatchRequest(socket, msg);
    }
  }

  private async dispatchRequest(socket: net.Socket, req: RpcRequest): Promise<void> {
    if (!this.onRequest) {
      this.sendSafe(socket, {
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      } satisfies RpcErrorResponse);
      return;
    }

    try {
      const result = await this.onRequest(req.method, req.params);
      this.sendSafe(socket, {
        jsonrpc: "2.0",
        id: req.id,
        result: result ?? null,
      } satisfies RpcSuccessResponse);
    } catch (err) {
      this.sendSafe(socket, {
        jsonrpc: "2.0",
        id: req.id,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : String(err),
        },
      } satisfies RpcErrorResponse);
    }
  }

  private sendSafe(socket: net.Socket, payload: unknown): void {
    if (socket.destroyed) {
      return;
    }
    try {
      socket.write(encodeFrame(payload, this.maxFrameBytes));
    } catch {
      socket.destroy();
    }
  }
}

export class LocalIpcClient {
  private readonly address: string;
  private readonly secret: string;
  private readonly handshakeTimeoutMs: number;
  private readonly idleTimeoutMs: number | undefined;
  private readonly onIdle: (() => void) | undefined;
  private readonly onRequest: RpcHandler | undefined;
  private readonly maxFrameBytes: number;
  private readonly defaultCallTimeoutMs: number;

  private socket: net.Socket | null = null;
  private authenticated = false;
  private readonly pendingCalls = new Map<number, PendingCall>();
  private nextCallId = 1;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(options: LocalIpcClientOptions) {
    this.address = options.address;
    this.secret = options.secret;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.idleTimeoutMs = options.idleTimeoutMs;
    this.onIdle = options.onIdle;
    this.onRequest = options.onRequest;
    this.maxFrameBytes = options.maxFrameBytes ?? MAX_IPC_MESSAGE_BYTES;
    this.defaultCallTimeoutMs = options.defaultCallTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  }

  get connected(): boolean {
    return this.authenticated && this.socket !== null && !this.socket.destroyed;
  }

  async connect(): Promise<void> {
    if (this.socket) {
      throw new Error("LocalIpcClient is already connected.");
    }

    const decoder = new FrameDecoder(this.maxFrameBytes);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const socket = net.createConnection(this.address);
      this.socket = socket;

      const handshakeTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(new Error("IPC handshake timed out."));
        }
      }, this.handshakeTimeoutMs);
      handshakeTimer.unref?.();

      const fail = (err: Error) => {
        clearTimeout(handshakeTimer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      socket.on("error", (err) => {
        fail(err);
      });

      socket.on("close", () => {
        clearTimeout(handshakeTimer);
        this.clearIdleTimer();
        this.authenticated = false;
        this.socket = null;
        this.rejectAllPending(new Error("IPC connection closed."));
        if (!settled) {
          settled = true;
          reject(new Error("IPC connection closed before handshake completed."));
        }
      });

      socket.on("data", (chunk: Buffer) => {
        let messages: unknown[];
        try {
          messages = decoder.push(chunk);
        } catch (err) {
          socket.destroy();
          fail(err instanceof Error ? err : new Error(String(err)));
          return;
        }

        for (const msg of messages) {
          if (!this.authenticated) {
            if (
              isRecord(msg) &&
              msg.type === "handshake_challenge" &&
              typeof msg.nonce === "string"
            ) {
              const signature = signHandshake(this.secret, msg.nonce);
              this.sendSafe(socket, {
                type: "handshake_response",
                signature,
              } satisfies HandshakeResponse);
              continue;
            }

            if (isRecord(msg) && msg.type === "handshake_ok") {
              clearTimeout(handshakeTimer);
              this.authenticated = true;
              this.resetIdleTimer();
              if (!settled) {
                settled = true;
                resolve();
              }
              continue;
            }

            if (isRecord(msg) && msg.type === "handshake_error") {
              const errorText =
                typeof msg.error === "string" ? msg.error : "IPC handshake rejected.";
              socket.destroy();
              fail(new Error(errorText));
              return;
            }

            socket.destroy();
            fail(new Error("Unexpected message during IPC handshake."));
            return;
          }

          this.resetIdleTimer();
          this.handleAuthenticatedMessage(socket, msg);
        }
      });
    });
  }

  async call<T = unknown>(
    method: string,
    params?: unknown,
    timeoutMs: number = this.defaultCallTimeoutMs,
  ): Promise<T> {
    if (!this.socket || !this.authenticated || this.socket.destroyed) {
      throw new Error("LocalIpcClient is not connected.");
    }

    this.resetIdleTimer();
    const id = this.nextCallId++;
    const request: RpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    const socket = this.socket;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(id);
        reject(new Error(`IPC RPC call "${method}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      timer.unref?.();

      this.pendingCalls.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
        socket,
      });

      try {
        socket.write(encodeFrame(request, this.maxFrameBytes));
      } catch (err) {
        clearTimeout(timer);
        this.pendingCalls.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async close(): Promise<void> {
    this.clearIdleTimer();
    this.rejectAllPending(new Error("LocalIpcClient closed."));
    this.authenticated = false;

    const socket = this.socket;
    this.socket = null;
    if (socket && !socket.destroyed) {
      await new Promise<void>((resolve) => {
        socket.once("close", () => resolve());
        socket.end();
        socket.destroySoon();
      });
    }
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    if (this.idleTimeoutMs === undefined || this.idleTimeoutMs <= 0) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.onIdle?.();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [id, pending] of this.pendingCalls) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pendingCalls.delete(id);
    }
  }

  private handleAuthenticatedMessage(socket: net.Socket, msg: unknown): void {
    if (isRpcResponse(msg)) {
      const pending = this.pendingCalls.get(msg.id);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pendingCalls.delete(msg.id);
      if ("error" in msg) {
        pending.reject(new Error(msg.error.message));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (isRpcRequest(msg)) {
      void this.dispatchRequest(socket, msg);
    }
  }

  private async dispatchRequest(socket: net.Socket, req: RpcRequest): Promise<void> {
    if (!this.onRequest) {
      this.sendSafe(socket, {
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      } satisfies RpcErrorResponse);
      return;
    }

    try {
      const result = await this.onRequest(req.method, req.params);
      this.sendSafe(socket, {
        jsonrpc: "2.0",
        id: req.id,
        result: result ?? null,
      } satisfies RpcSuccessResponse);
    } catch (err) {
      this.sendSafe(socket, {
        jsonrpc: "2.0",
        id: req.id,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : String(err),
        },
      } satisfies RpcErrorResponse);
    }
  }

  private sendSafe(socket: net.Socket, payload: unknown): void {
    if (socket.destroyed) {
      return;
    }
    try {
      socket.write(encodeFrame(payload, this.maxFrameBytes));
    } catch {
      socket.destroy();
    }
  }
}
