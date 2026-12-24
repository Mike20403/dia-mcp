import { DomainPolicyEngine, type PolicyMode } from "./domain-policy.js";
import { validateUrlScheme } from "./scheme-firewall.js";

export type RiskTier = "read-only" | "standard" | "destructive" | "experimental";

export interface PolicyEvaluationInput {
  tool: string;
  tier: RiskTier;
  url?: string;
  profile?: string;
  allowAboutBlank?: boolean;
  allowLocalhost?: boolean;
}

export interface PolicyDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  code:
    | "ALLOW"
    | "DENY_KILL_SWITCH"
    | "DENY_PROFILE_ISOLATION"
    | "DENY_SCHEME"
    | "DENY_DOMAIN"
    | "DENY_READ_ONLY"
    | "DENY_EXPERIMENTAL";
  ruleMatched: string;
  reason?: string;
}

export interface PepConfig {
  mode: PolicyMode;
  allowlist?: string[];
  denylist?: string[];
  includeDefaultDenylist?: boolean;
  boundProfile?: string;
  allowExperimental?: boolean;
  isKillSwitchActive?: () => boolean;
}

export class PolicyEnforcementPoint {
  private readonly domainPolicy: DomainPolicyEngine;
  private readonly allowExperimental: boolean;
  private readonly isKillSwitchActive: () => boolean;

  constructor(config: PepConfig) {
    this.domainPolicy = new DomainPolicyEngine({
      mode: config.mode,
      allowlist: config.allowlist,
      denylist: config.denylist,
      includeDefaultDenylist: config.includeDefaultDenylist,
      boundProfile: config.boundProfile,
    });
    this.allowExperimental = config.allowExperimental ?? false;
    this.isKillSwitchActive = config.isKillSwitchActive ?? (() => false);
  }

  getMode(): PolicyMode {
    return this.domainPolicy.getMode();
  }

  getBoundProfile(): string | undefined {
    return this.domainPolicy.getBoundProfile();
  }

  evaluate(input: PolicyEvaluationInput): PolicyDecision {
    if (this.isKillSwitchActive()) {
      return {
        allowed: false,
        requiresConfirmation: false,
        code: "DENY_KILL_SWITCH",
        ruleMatched: "kill-switch.active",
        reason: "Emergency kill switch is active. Run 'dia-mcp resume' to re-enable.",
      };
    }

    if (input.tier === "experimental" && !this.allowExperimental) {
      return {
        allowed: false,
        requiresConfirmation: false,
        code: "DENY_EXPERIMENTAL",
        ruleMatched: "tier.experimental-disabled",
        reason: `Tool '${input.tool}' is experimental and disabled by default.`,
      };
    }

    const profileCheck = this.domainPolicy.checkProfile(input.profile);
    if (!profileCheck.allowed) {
      return {
        allowed: false,
        requiresConfirmation: false,
        code: "DENY_PROFILE_ISOLATION",
        ruleMatched: profileCheck.ruleMatched,
        reason: profileCheck.reason,
      };
    }

    const mutating = input.tier === "standard" || input.tier === "destructive";
    if (mutating && this.domainPolicy.getMode() === "read-only") {
      return {
        allowed: false,
        requiresConfirmation: false,
        code: "DENY_READ_ONLY",
        ruleMatched: "mode.read-only",
        reason: `Tool '${input.tool}' (${input.tier}) is blocked in 'read-only' mode.`,
      };
    }

    if (input.url) {
      const scheme = validateUrlScheme(input.url, {
        allowAboutBlank: input.allowAboutBlank,
        allowLocalhost: input.allowLocalhost,
      });
      if (!scheme.allowed) {
        return {
          allowed: false,
          requiresConfirmation: false,
          code: "DENY_SCHEME",
          ruleMatched: `scheme:${scheme.scheme ?? "invalid"}`,
          reason: scheme.reason,
        };
      }

      if (scheme.origin && scheme.origin !== "about:blank") {
        const hostname = new URL(scheme.origin).hostname;
        const domainCheck = this.domainPolicy.checkHost(hostname, mutating);
        if (!domainCheck.allowed) {
          return {
            allowed: false,
            requiresConfirmation: false,
            code: domainCheck.ruleMatched === "mode.read-only" ? "DENY_READ_ONLY" : "DENY_DOMAIN",
            ruleMatched: domainCheck.ruleMatched,
            reason: domainCheck.reason,
          };
        }
      }
    }

    return {
      allowed: true,
      requiresConfirmation: input.tier === "destructive",
      code: "ALLOW",
      ruleMatched: input.tier === "destructive" ? "tier.destructive-confirm" : "policy.allow",
    };
  }
}
