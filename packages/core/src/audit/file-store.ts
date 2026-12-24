import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  type AuditEntry,
  type AuditEntryInput,
  GENESIS_HASH,
  HashChainAuditLog,
} from "./hash-chain.js";

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function computeEntryHash(entry: Omit<AuditEntry, "entryHash">): string {
  return sha256(JSON.stringify(entry));
}

function parseLines(raw: string): { entries: AuditEntry[]; malformedAtSeq?: number } {
  const entries: AuditEntry[] = [];
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { entries, malformedAtSeq: entries.length + 1 };
      }
      entries.push(parsed as AuditEntry);
    } catch {
      return { entries, malformedAtSeq: entries.length + 1 };
    }
  }
  return { entries };
}

export class AuditFileStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  getFilePath(): string {
    return this.filePath;
  }

  readEntries(): AuditEntry[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    const raw = readFileSync(this.filePath, "utf8");
    const { entries, malformedAtSeq } = parseLines(raw);
    if (malformedAtSeq !== undefined) {
      throw new Error(`Malformed JSON audit entry at sequence ${malformedAtSeq}`);
    }
    return entries;
  }

  append(input: AuditEntryInput): AuditEntry {
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });

    const existing = this.readEntries();
    const prev = existing.at(-1);
    const prevHash = prev ? prev.entryHash : GENESIS_HASH;
    const seq = existing.length + 1;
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

    appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });

    return entry;
  }

  static verifyFile(filePath: string): { valid: boolean; count: number; brokenAtSeq?: number } {
    if (!existsSync(filePath)) {
      return { valid: true, count: 0 };
    }
    const raw = readFileSync(filePath, "utf8");
    const { entries, malformedAtSeq } = parseLines(raw);
    if (malformedAtSeq !== undefined) {
      return { valid: false, count: entries.length, brokenAtSeq: malformedAtSeq };
    }

    const result = HashChainAuditLog.verify(entries);
    if (result.valid) {
      return { valid: true, count: entries.length };
    }
    return {
      valid: false,
      count: entries.length,
      brokenAtSeq: result.brokenAtSeq,
    };
  }
}
