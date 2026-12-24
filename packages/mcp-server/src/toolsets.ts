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

export const FULL_TOOL_CATALOG: readonly ToolCatalogEntry[] = [
  // core (9)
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
    name: "dia_session_connect",
    toolset: "core",
    tier: "standard",
    description:
      "Connect to an available browser transport and optionally bind an active tab for subsequent calls.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_session_launch_isolated",
    toolset: "core",
    tier: "standard",
    description:
      "Initialize an isolated CDP browser session using a dedicated temporary user data directory.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "dia_session_close",
    toolset: "core",
    tier: "standard",
    description:
      "Close active driver connections and clear in-memory tab, snapshot, and mock session state.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_profile_list",
    toolset: "core",
    tier: "read-only",
    description: "List Dia Browser profiles and tab counts scoped to the active profile lock.",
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

  // nav (5)
  {
    name: "dia_tab_open",
    toolset: "nav",
    tier: "standard",
    description: "Open a new browser tab after passing the PEP scheme, domain, and taint checks.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_tab_close",
    toolset: "nav",
    tier: "standard",
    description: "Close a browser tab by ID.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_navigate",
    toolset: "nav",
    tier: "standard",
    description:
      "Navigate a tab to a validated URL or step back, forward, or reload navigation history.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_wait_for",
    toolset: "nav",
    tier: "read-only",
    description:
      "Wait until a selector, text fragment, or URL substring appears in the target tab.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_dialog_handle",
    toolset: "nav",
    tier: "standard",
    description: "Accept or dismiss a JavaScript alert, confirm, or prompt dialog in a tab.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },

  // interact (7)
  {
    name: "dia_click",
    toolset: "interact",
    tier: "standard",
    description: "Click an element by snapshot uid, CSS selector, or viewport coordinates.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_type",
    toolset: "interact",
    tier: "standard",
    description:
      "Type text into a focused or targeted element while automatically redacting sensitive inputs from audit logs.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_form_fill",
    toolset: "interact",
    tier: "standard",
    description:
      "Fill multiple form fields in sequence while redacting sensitive values from audit logs.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_press_key",
    toolset: "interact",
    tier: "standard",
    description: "Dispatch a keyboard key press (with optional modifiers) in the active tab.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_scroll",
    toolset: "interact",
    tier: "standard",
    description: "Scroll the active tab viewport or bring a matching element into view.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_file_upload",
    toolset: "interact",
    tier: "destructive",
    description:
      "Upload local files strictly contained within configured allowedUploadRoots (blocks traversal and symlink escapes).",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_evaluate_js",
    toolset: "interact",
    tier: "destructive",
    description:
      "Evaluate JavaScript in a tab (destructive tier; requires PEP allowance and confirmation metadata).",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  },

  // observe (5)
  {
    name: "dia_snapshot",
    toolset: "observe",
    tier: "read-only",
    description:
      "Capture a distilled accessibility tree snapshot (or diff from an earlier generation), always wrapped in untrusted-content nonce framing.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "dia_read_content",
    toolset: "observe",
    tier: "read-only",
    description:
      "Extract visible page text with hidden/script/style elements stripped and wrapped in untrusted-content nonce framing.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "dia_screenshot",
    toolset: "observe",
    tier: "read-only",
    description: "Capture a screenshot of the target tab in png, jpeg, or webp format.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "dia_element_inspect",
    toolset: "observe",
    tier: "read-only",
    description: "Inspect accessibility fingerprint and element metadata by uid or selector.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_a11y_audit",
    toolset: "observe",
    tier: "read-only",
    description:
      "Run structural accessibility checks against the tab's distilled accessibility tree.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // devtools (8)
  {
    name: "dia_console_list",
    toolset: "devtools",
    tier: "read-only",
    description:
      "List recent console messages from the tab's bounded ring buffer with secret scrubbing.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_network_list",
    toolset: "devtools",
    tier: "read-only",
    description:
      "List recent network requests captured for the tab with optional status filtering.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_network_inspect",
    toolset: "devtools",
    tier: "read-only",
    description:
      "Inspect a network request/response with auth headers redacted and bodies scrubbed by default.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_network_mock",
    toolset: "devtools",
    tier: "destructive",
    description: "List, add, remove, or clear session-scoped network mock/block rules.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "dia_emulate",
    toolset: "devtools",
    tier: "standard",
    description:
      "Apply viewport, color-scheme, or user-agent overrides via Emulation.* (never Browser.setWindowBounds).",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_storage_inspect",
    toolset: "devtools",
    tier: "read-only",
    description:
      "Inspect cookies, localStorage, and sessionStorage with values redacted by default and HttpOnly/Secure cookies always masked.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "dia_storage_mutate",
    toolset: "devtools",
    tier: "destructive",
    description:
      "Set, remove, or clear cookies, localStorage, or sessionStorage entries (destructive tier).",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "dia_perf_trace",
    toolset: "devtools",
    tier: "read-only",
    description:
      "Summarize Core Web Vitals (LCP, CLS, FCP, long tasks) from trace events or live performance entries.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // dia-native (3)
  {
    name: "dia_tab_group_manage",
    toolset: "dia-native",
    tier: "standard",
    description: "List, create, update, collapse, or ungroup tab groups via the Dia extension.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "dia_context_bundle",
    toolset: "dia-native",
    tier: "read-only",
    description:
      "Gather a profile-scoped bundle of open tabs (and optional distilled snapshots) wrapped in untrusted-content framing.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "dia_artifact_cleanup",
    toolset: "dia-native",
    tier: "standard",
    description: "Remove stale temporary artifacts strictly inside the configured artifactDir.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

/**
 * Alias retained for backwards compatibility with v0.1 callers and tests.
 */
export const MVP_TOOL_CATALOG: readonly ToolCatalogEntry[] = FULL_TOOL_CATALOG;

const TOOL_CATALOG_BY_NAME = new Map<string, ToolCatalogEntry>(
  FULL_TOOL_CATALOG.map((entry) => [entry.name, entry]),
);

export function getToolCatalogEntry(name: string): ToolCatalogEntry | undefined {
  return TOOL_CATALOG_BY_NAME.get(name);
}

export function resolveToolsets(preset: ToolsetPreset = "standard"): ToolsetName[] {
  return [...TOOLSET_PRESETS[preset]];
}
