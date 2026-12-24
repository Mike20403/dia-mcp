#!/usr/bin/env node
// Chrome Native Messaging stdio <-> Local IPC relay for dia-mcp Companion.
// Uses 4-byte little-endian uint32 length-prefixed JSON framing on both ends.

import { createHmac } from "node:crypto";
import net from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

export function getDefaultIpcAddress() {
  if (process.env.DIA_IPC_ADDRESS) {
    return process.env.DIA_IPC_ADDRESS;
  }
  if (process.platform === "win32") {
    return "\\\\.\\pipe\\dia-mcp-nmh";
  }
  return join(homedir(), ".dia-mcp", "nmh.sock");
}

export function encodeFrame(payload) {
  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new TypeError("Native messaging payload is not JSON-serializable.");
  }
  const body = Buffer.from(json, "utf8");
  if (body.byteLength > MAX_MESSAGE_BYTES) {
    throw new RangeError(
      `Frame size ${body.byteLength} bytes exceeds maximum of ${MAX_MESSAGE_BYTES} bytes.`,
    );
  }
  const frame = Buffer.allocUnsafe(4 + body.byteLength);
  frame.writeUInt32LE(body.byteLength, 0);
  body.copy(frame, 4);
  return frame;
}

export function createFrameDecoder(maxBytes = MAX_MESSAGE_BYTES) {
  let buffer = Buffer.alloc(0);
  return {
    push(chunk) {
      if (chunk.byteLength === 0) {
        return [];
      }
      buffer = buffer.byteLength === 0 ? Buffer.from(chunk) : Buffer.concat([buffer, chunk]);
      const messages = [];
      while (buffer.byteLength >= 4) {
        const length = buffer.readUInt32LE(0);
        if (length > maxBytes) {
          buffer = Buffer.alloc(0);
          throw new RangeError(`Incoming frame length ${length} exceeds maximum of ${maxBytes}.`);
        }
        if (buffer.byteLength < 4 + length) {
          break;
        }
        const text = buffer.subarray(4, 4 + length).toString("utf8");
        const remaining = buffer.byteLength - (4 + length);
        buffer = remaining === 0 ? Buffer.alloc(0) : Buffer.from(buffer.subarray(4 + length));
        messages.push(JSON.parse(text));
      }
      return messages;
    },
  };
}

function signHandshake(secret, nonce) {
  return createHmac("sha256", secret).update(nonce, "utf8").digest("hex");
}

function startRelay() {
  const address = getDefaultIpcAddress();
  const secret = process.env.DIA_IPC_SECRET;
  const stdinDecoder = createFrameDecoder();
  const ipcDecoder = createFrameDecoder();

  const socket = net.createConnection(address);
  let handshakeDone = !secret;
  const pendingFromExtension = [];

  const shutdown = (code = 0) => {
    if (!socket.destroyed) {
      socket.destroy();
    }
    process.exitCode = code;
  };

  socket.on("connect", () => {
    if (handshakeDone) {
      for (const msg of pendingFromExtension.splice(0)) {
        socket.write(encodeFrame(msg));
      }
    }
  });

  socket.on("data", (chunk) => {
    let messages;
    try {
      messages = ipcDecoder.push(chunk);
    } catch (err) {
      process.stderr.write(`dia-mcp nmh-host ipc decode error: ${err.message}\n`);
      shutdown(1);
      return;
    }

    for (const msg of messages) {
      if (secret && !handshakeDone) {
        if (msg?.type === "handshake_challenge" && typeof msg.nonce === "string") {
          socket.write(
            encodeFrame({
              type: "handshake_response",
              signature: signHandshake(secret, msg.nonce),
            }),
          );
          continue;
        }
        if (msg?.type === "handshake_ok") {
          handshakeDone = true;
          for (const queued of pendingFromExtension.splice(0)) {
            socket.write(encodeFrame(queued));
          }
          continue;
        }
        if (msg?.type === "handshake_error") {
          process.stderr.write(`dia-mcp nmh-host handshake rejected: ${msg.error ?? "unknown"}\n`);
          shutdown(1);
          return;
        }
      }

      if (!process.stdout.destroyed) {
        process.stdout.write(encodeFrame(msg));
      }
    }
  });

  socket.on("error", (err) => {
    process.stderr.write(`dia-mcp nmh-host ipc error: ${err.message}\n`);
    shutdown(1);
  });

  socket.on("close", () => {
    shutdown(process.exitCode ?? 0);
  });

  process.stdin.on("data", (chunk) => {
    let messages;
    try {
      messages = stdinDecoder.push(chunk);
    } catch (err) {
      process.stderr.write(`dia-mcp nmh-host stdin decode error: ${err.message}\n`);
      shutdown(1);
      return;
    }

    for (const msg of messages) {
      if (!handshakeDone || socket.connecting) {
        pendingFromExtension.push(msg);
      } else if (!socket.destroyed) {
        socket.write(encodeFrame(msg));
      }
    }
  });

  process.stdin.on("end", () => {
    if (!socket.destroyed) {
      socket.end();
    }
  });

  process.stdout.on("error", () => {
    shutdown(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startRelay();
}
