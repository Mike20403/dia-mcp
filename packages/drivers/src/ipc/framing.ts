export const MAX_IPC_MESSAGE_BYTES = 4 * 1024 * 1024;

export function encodeFrame(payload: unknown, maxBytes: number = MAX_IPC_MESSAGE_BYTES): Buffer {
  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new TypeError("IPC payload is not JSON-serializable.");
  }
  const body = Buffer.from(json, "utf8");
  if (body.byteLength > maxBytes) {
    throw new RangeError(
      `IPC frame size ${body.byteLength} bytes exceeds maximum of ${maxBytes} bytes.`,
    );
  }
  const frame = Buffer.allocUnsafe(4 + body.byteLength);
  frame.writeUInt32LE(body.byteLength, 0);
  body.copy(frame, 4);
  return frame;
}

export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly maxBytes: number;

  constructor(maxBytes: number = MAX_IPC_MESSAGE_BYTES) {
    this.maxBytes = maxBytes;
  }

  push(chunk: Buffer): unknown[] {
    if (chunk.byteLength === 0) {
      return [];
    }

    this.buffer =
      this.buffer.byteLength === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);

    const messages: unknown[] = [];

    while (this.buffer.byteLength >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length > this.maxBytes) {
        this.buffer = Buffer.alloc(0);
        throw new RangeError(
          `Incoming IPC frame length ${length} bytes exceeds maximum of ${this.maxBytes} bytes.`,
        );
      }

      if (this.buffer.byteLength < 4 + length) {
        break;
      }

      const bodyText = this.buffer.subarray(4, 4 + length).toString("utf8");
      const remaining = this.buffer.byteLength - (4 + length);
      this.buffer =
        remaining === 0 ? Buffer.alloc(0) : Buffer.from(this.buffer.subarray(4 + length));

      messages.push(JSON.parse(bodyText));
    }

    return messages;
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
  }
}
