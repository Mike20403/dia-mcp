export type PolicyMode = "read-only" | "supervised" | "allowlist-only";

export const DEFAULT_SENSITIVE_DENYLIST: readonly string[] = [
  "*.1password.com",
  "vault.bitwarden.com",
  "accounts.google.com",
  "*.okta.com",
  "login.microsoftonline.com",
  "checkout.stripe.com",
  "*.paypal.com",
];

export interface DomainPolicyConfig {
  mode: PolicyMode;
  allowlist?: string[];
  denylist?: string[];
  includeDefaultDenylist?: boolean;
  boundProfile?: string;
}

export interface DomainDecision {
  allowed: boolean;
  ruleMatched: string;
  reason?: string;
}

export function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const host = hostname.trim().toLowerCase();
  const pat = pattern.trim().toLowerCase();
  if (!pat) return false;
  if (pat.startsWith("*.")) {
    const suffix = pat.slice(2);
    return host === suffix || host.endsWith(`.${suffix}`);
  }
  return host === pat;
}

export class DomainPolicyEngine {
  private readonly mode: PolicyMode;
  private readonly allowlist: string[];
  private readonly denylist: string[];
  private readonly boundProfile?: string;

  constructor(config: DomainPolicyConfig) {
    this.mode = config.mode;
    this.allowlist = config.allowlist ?? [];
    const baseDeny = config.includeDefaultDenylist === false ? [] : [...DEFAULT_SENSITIVE_DENYLIST];
    this.denylist = [...baseDeny, ...(config.denylist ?? [])];
    this.boundProfile = config.boundProfile;
  }

  getMode(): PolicyMode {
    return this.mode;
  }

  getBoundProfile(): string | undefined {
    return this.boundProfile;
  }

  checkProfile(profile?: string): DomainDecision {
    if (!this.boundProfile || !profile) {
      return { allowed: true, ruleMatched: "profile.unlocked" };
    }
    if (profile !== this.boundProfile) {
      return {
        allowed: false,
        ruleMatched: "profile.isolation-violation",
        reason: `Cross-profile access denied: session is locked to '${this.boundProfile}', got '${profile}'`,
      };
    }
    return { allowed: true, ruleMatched: "profile.matched" };
  }

  checkHost(hostname: string, mutating: boolean): DomainDecision {
    const host = hostname.trim().toLowerCase();

    for (const pattern of this.denylist) {
      if (matchesDomainPattern(host, pattern)) {
        return {
          allowed: false,
          ruleMatched: `denylist:${pattern}`,
          reason: `Domain '${host}' matches sensitive denylist rule '${pattern}'`,
        };
      }
    }

    if (this.mode === "read-only" && mutating) {
      return {
        allowed: false,
        ruleMatched: "mode.read-only",
        reason: "Mutating actions are blocked while policy mode is 'read-only'",
      };
    }

    if (this.mode === "allowlist-only") {
      const matched = this.allowlist.find((pattern) => matchesDomainPattern(host, pattern));
      if (!matched) {
        return {
          allowed: false,
          ruleMatched: "mode.allowlist-miss",
          reason: `Domain '${host}' is not in the allowlist`,
        };
      }
      return { allowed: true, ruleMatched: `allowlist:${matched}` };
    }

    const allowMatch = this.allowlist.find((pattern) => matchesDomainPattern(host, pattern));
    if (allowMatch) {
      return { allowed: true, ruleMatched: `allowlist:${allowMatch}` };
    }

    return { allowed: true, ruleMatched: `mode.${this.mode}.default-allow` };
  }
}
