import { createHash } from "node:crypto";
import { type AuditEntry, AuditFileStore } from "@dia-mcp/core";

export interface OtelSpan {
  traceId: string;
  spanId: string;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  status: {
    code: "OK" | "ERROR";
    message?: string;
  };
  attributes: {
    "service.name": string;
    "dia.seq": number;
    "dia.tool": string;
    "dia.decision": "ALLOW" | "DENY";
    "dia.rule_matched": string;
    "dia.transport": string;
    "dia.args_hash": string;
    "dia.entry_hash": string;
    "dia.origin"?: string;
    "dia.profile"?: string;
  };
}

export interface AuditVerificationResult {
  valid: boolean;
  count: number;
  brokenAtSeq?: number;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function toUnixNano(ts: string): bigint {
  const parsedMs = Date.parse(ts);
  if (!Number.isFinite(parsedMs)) {
    return 0n;
  }
  return BigInt(parsedMs) * 1_000_000n;
}

function durationMsToNano(durationMs: number): bigint {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return 0n;
  }
  return BigInt(Math.round(durationMs * 1_000_000));
}

export function verifyAuditLog(filePath: string): AuditVerificationResult {
  return AuditFileStore.verifyFile(filePath);
}

/**
 * Converts hash-chained AuditEntry records into OpenTelemetry-compatible JSON spans.
 * Strictly allowlists metadata attributes so raw arguments or secrets are never exported.
 */
export function exportOtelTrace(
  entries: readonly AuditEntry[],
  serviceName = "dia-mcp",
): OtelSpan[] {
  const firstEntry = entries[0];
  if (!firstEntry) {
    return [];
  }

  const traceId = sha256Hex(`${serviceName}:${firstEntry.prevHash}:${firstEntry.entryHash}`).slice(
    0,
    32,
  );

  return entries.map((entry) => {
    const startNano = toUnixNano(entry.ts);
    const endNano = startNano + durationMsToNano(entry.durationMs);
    const spanId = sha256Hex(entry.entryHash).slice(0, 16);

    const attributes: OtelSpan["attributes"] = {
      "service.name": serviceName,
      "dia.seq": entry.seq,
      "dia.tool": entry.tool,
      "dia.decision": entry.decision,
      "dia.rule_matched": entry.ruleMatched,
      "dia.transport": entry.transport,
      "dia.args_hash": entry.argsHash,
      "dia.entry_hash": entry.entryHash,
    };

    if (entry.origin !== undefined) {
      attributes["dia.origin"] = entry.origin;
    }
    if (entry.profile !== undefined) {
      attributes["dia.profile"] = entry.profile;
    }

    const status: OtelSpan["status"] =
      entry.decision === "ALLOW" ? { code: "OK" } : { code: "ERROR", message: entry.ruleMatched };

    return {
      traceId,
      spanId,
      name: entry.tool,
      startTimeUnixNano: startNano.toString(),
      endTimeUnixNano: endNano.toString(),
      status,
      attributes,
    };
  });
}
