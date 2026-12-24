import { createHash } from "node:crypto";

export const GENESIS_HASH = "0".repeat(64);

export interface AuditEntryInput {
  tool: string;
  origin?: string;
  profile?: string;
  transport: string;
  args: unknown;
  decision: "ALLOW" | "DENY";
  ruleMatched: string;
  durationMs: number;
  ts?: string;
}

export interface AuditEntry {
  seq: number;
  ts: string;
  tool: string;
  origin?: string;
  profile?: string;
  transport: string;
  argsHash: string;
  decision: "ALLOW" | "DENY";
  ruleMatched: string;
  durationMs: number;
  prevHash: string;
  entryHash: string;
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function computeEntryHash(entry: Omit<AuditEntry, "entryHash">): string {
  return sha256(JSON.stringify(entry));
}

export class HashChainAuditLog {
  private readonly entries: AuditEntry[] = [];

  append(input: AuditEntryInput): AuditEntry {
    const prev = this.entries.at(-1);
    const prevHash = prev ? prev.entryHash : GENESIS_HASH;
    const seq = this.entries.length + 1;
    const argsHash = `sha256:${sha256(JSON.stringify(input.args ?? null))}`;

    const partial: Omit<AuditEntry, "entryHash"> = {
      seq,
      ts: input.ts ?? new Date().toISOString(),
      tool: input.tool,
      origin: input.origin,
      profile: input.profile,
      transport: input.transport,
      argsHash,
      decision: input.decision,
      ruleMatched: input.ruleMatched,
      durationMs: input.durationMs,
      prevHash,
    };
    const entry: AuditEntry = {
      ...partial,
      entryHash: computeEntryHash(partial),
    };
    this.entries.push(entry);
    return entry;
  }

  getEntries(): readonly AuditEntry[] {
    return this.entries;
  }

  static verify(entries: readonly AuditEntry[]): { valid: boolean; brokenAtSeq?: number } {
    let expectedPrev = GENESIS_HASH;
    for (const entry of entries) {
      if (entry.prevHash !== expectedPrev) {
        return { valid: false, brokenAtSeq: entry.seq };
      }
      const { entryHash, ...rest } = entry;
      if (computeEntryHash(rest) !== entryHash) {
        return { valid: false, brokenAtSeq: entry.seq };
      }
      expectedPrev = entryHash;
    }
    return { valid: true };
  }
}
