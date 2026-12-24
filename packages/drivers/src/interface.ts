export type TransportTier = "applescript" | "extension-nmh" | "cdp-isolated" | "cdp-live";

export type Capability =
  | "profile_list"
  | "tab_list"
  | "tab_open"
  | "tab_close"
  | "window_manage"
  | "snapshot"
  | "interact"
  | "screenshot"
  | "console"
  | "network"
  | "perf_trace"
  | "tab_groups"
  | "resize_page"
  | "take_heapsnapshot";

export const DIA_UNSUPPORTED_CAPABILITIES: Readonly<Record<string, string>> = {
  resize_page:
    "Dia rejects Browser.setWindowBounds; use Emulation.setDeviceMetricsOverride instead.",
  take_heapsnapshot: "HeapProfiler.takeHeapSnapshot fails on Dia Browser (Chromium 159 / ArcCore).",
};

export interface ProfileHandle {
  name: string;
  index: number;
  tabCount: number;
}

export interface TabHandle {
  id: string;
  title: string;
  url: string;
  profile: string;
  loading: boolean;
  isFavorite: boolean;
  isPinned: boolean;
  isFocused: boolean;
}

export interface WindowHandle {
  id: string;
  name: string;
  activeProfile: string;
  index: number;
}

export type DriverErrorCode =
  | "CAPABILITY_REQUIRES_CDP"
  | "CAPABILITY_REQUIRES_EXTENSION"
  | "CAPABILITY_UNSUPPORTED_ON_DIA"
  | "DRIVER_UNAVAILABLE"
  | "OSASCRIPT_FAILED";

export class DriverError extends Error {
  readonly code: DriverErrorCode;
  readonly capability?: Capability;
  readonly suggestedAction?: string;

  constructor(
    code: DriverErrorCode,
    message: string,
    options?: { capability?: Capability; suggestedAction?: string; cause?: unknown },
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = "DriverError";
    this.code = code;
    this.capability = options?.capability;
    this.suggestedAction = options?.suggestedAction;
  }
}

export interface BrowserDriver {
  readonly tier: TransportTier;
  readonly capabilities: ReadonlySet<Capability>;
  listProfiles(): Promise<ProfileHandle[]>;
  listTabs(profile?: string): Promise<TabHandle[]>;
}
