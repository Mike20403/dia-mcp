import { matchesDomainPattern } from "./domain-policy.js";

export type TaintSensitivity = "public" | "private" | "authenticated";

export interface TaintRecord {
  origin: string;
  sensitivity: TaintSensitivity;
  recordedAt: string;
}

export interface ExfiltrationCheckOptions {
  hasQueryParams?: boolean;
  mutating?: boolean;
  allowlist?: string[];
}

export interface ExfiltrationCheckResult {
  allowed: boolean;
  flagged: boolean;
  reason?: string;
  taintedOrigins: string[];
  targetOrigin: string;
}

const SENSITIVITY_RANK: Record<TaintSensitivity, number> = {
  public: 0,
  private: 1,
  authenticated: 2,
};

function normalizeOriginAndHost(raw: string): { origin: string; hostname: string } {
  const trimmed = raw.trim().toLowerCase();
  try {
    const url = new URL(trimmed);
    return { origin: url.origin.toLowerCase(), hostname: url.hostname.toLowerCase() };
  } catch {
    const withoutPath = trimmed.split("/")[0] ?? trimmed;
    const hostname = withoutPath.split(":")[0] ?? withoutPath;
    return { origin: withoutPath, hostname };
  }
}

function extractAllowlistHostname(pattern: string): string {
  const trimmed = pattern.trim().toLowerCase();
  if (trimmed.includes("://")) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export class TaintTracker {
  private readonly records = new Map<string, TaintRecord>();

  recordRead(origin: string, sensitivity: TaintSensitivity): void {
    const { origin: normalizedOrigin } = normalizeOriginAndHost(origin);
    if (!normalizedOrigin) return;

    const existing = this.records.get(normalizedOrigin);
    if (existing && SENSITIVITY_RANK[existing.sensitivity] >= SENSITIVITY_RANK[sensitivity]) {
      return;
    }

    this.records.set(normalizedOrigin, {
      origin: normalizedOrigin,
      sensitivity,
      recordedAt: new Date().toISOString(),
    });
  }

  getTaintedOrigins(): TaintRecord[] {
    const tainted: TaintRecord[] = [];
    for (const record of this.records.values()) {
      if (record.sensitivity === "private" || record.sensitivity === "authenticated") {
        tainted.push({ ...record });
      }
    }
    return tainted;
  }

  clear(): void {
    this.records.clear();
  }

  checkNavigationOrWrite(
    targetOrigin: string,
    options: ExfiltrationCheckOptions = {},
  ): ExfiltrationCheckResult {
    const { origin: normalizedTarget, hostname: targetHostname } =
      normalizeOriginAndHost(targetOrigin);
    const tainted = this.getTaintedOrigins();
    const taintedList = tainted.map((r) => r.origin);

    if (tainted.length === 0) {
      return {
        allowed: true,
        flagged: false,
        taintedOrigins: [],
        targetOrigin: normalizedTarget,
      };
    }

    const isRiskyAction = Boolean(options.hasQueryParams || options.mutating);
    if (!isRiskyAction) {
      return {
        allowed: true,
        flagged: false,
        taintedOrigins: taintedList,
        targetOrigin: normalizedTarget,
      };
    }

    const otherTainted = taintedList.filter((origin) => origin !== normalizedTarget);
    if (otherTainted.length === 0) {
      return {
        allowed: true,
        flagged: false,
        taintedOrigins: taintedList,
        targetOrigin: normalizedTarget,
      };
    }

    const allowlist = options.allowlist ?? [];
    const matchedAllowlist = allowlist.find((pattern) =>
      matchesDomainPattern(targetHostname, extractAllowlistHostname(pattern)),
    );
    if (matchedAllowlist) {
      return {
        allowed: true,
        flagged: false,
        taintedOrigins: taintedList,
        targetOrigin: normalizedTarget,
      };
    }

    const actionKind = options.mutating ? "mutating request" : "query-parameter navigation";
    return {
      allowed: false,
      flagged: true,
      reason: `Potential cross-origin exfiltration via ${actionKind} to '${normalizedTarget}' after reading sensitive data from [${otherTainted.join(", ")}]`,
      taintedOrigins: otherTainted,
      targetOrigin: normalizedTarget,
    };
  }
}
