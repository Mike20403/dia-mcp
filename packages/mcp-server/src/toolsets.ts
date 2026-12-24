import type { RiskTier } from "@dia-mcp/core";

export type ToolsetName =
  | "core"
  | "nav"
  | "interact"
  | "observe"
  | "devtools"
  | "dia-native"
  | "experimental";
export type ToolsetPreset = "slim" | "standard" | "devtools" | "dia-power" | "full";

export const TOOLSET_PRESETS: Readonly<Record<ToolsetPreset, readonly ToolsetName[]>> = {
  slim: ["core"],
  standard: ["core", "nav", "interact", "observe"],
  devtools: ["core", "nav", "interact", "observe", "devtools"],
  "dia-power": ["core", "nav", "interact", "observe", "dia-native"],
  full: ["core", "nav", "interact", "observe", "devtools", "dia-native", "experimental"],
};

export interface ToolAnnotationMeta {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface ToolCatalogEntry {
  name: string;
  toolset: ToolsetName;
  tier: RiskTier;
  description: string;
  annotations: ToolAnnotationMeta;
}

export const MVP_TOOL_CATALOG: readonly ToolCatalogEntry[] = [
  {
    name: "dia_session_status",
    toolset: "core",
    tier: "read-only",
    description:
      "Inspect active dia-mcp transport tiers, policy mode, profile lock, and kill-switch status.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_profile_list",
    toolset: "core",
    tier: "read-only",
    description: "List Dia Browser profiles and tab counts via Tier 1 AppleScript (Dia.sdef).",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_tab_list",
    toolset: "core",
    tier: "read-only",
    description:
      "List open Dia tabs (including pinned/sleeping tabs) scoped to the active profile lock.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_policy_check",
    toolset: "core",
    tier: "read-only",
    description: "Pre-flight check whether a URL, risk tier, and profile pass the fail-closed PEP.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_toolset_manage",
    toolset: "core",
    tier: "read-only",
    description:
      "List or inspect available toolset presets and active toolsets for token-budget control.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_hitl_handoff",
    toolset: "core",
    tier: "read-only",
    description: "Request human-in-the-loop action for login, 2FA, CAPTCHA, or payment steps.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

export function resolveToolsets(preset: ToolsetPreset = "standard"): ToolsetName[] {
  return [...TOOLSET_PRESETS[preset]];
}
