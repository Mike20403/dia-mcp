export type TransportTier = "extension-nmh" | "cdp-isolated" | "cdp-attach" | "applescript";

export type IpcKind = "unix-socket" | "named-pipe";

export type DiaPackaging = "app-bundle" | "msix" | "standalone" | "none";

export type GracefulQuitMechanism = "sigterm" | "wm-close" | "sigterm-generic";

export interface DiaInstallInfo {
  present: boolean;
  packaging: DiaPackaging;
  executablePath: string | null;
  userDataDir: string | null;
  version: string | null;
}

export interface NativeMessagingTarget {
  kind: "filesystem" | "windows-registry";
  path: string;
  exists: boolean;
  role: "dia-user-data" | "chrome-shared" | "windows-registry-dia" | "windows-registry-chrome";
}

export interface PlatformAdapter {
  readonly platform: NodeJS.Platform;
  readonly ipcKind: IpcKind;
  readonly gracefulQuit: GracefulQuitMechanism;
  readonly osEnhancers: readonly string[];
  getIpcAddress(dataDir: string): string;
  detectDiaInstall(): Promise<DiaInstallInfo>;
  getNativeMessagingTargets(): NativeMessagingTarget[];
  getNotes(): string | undefined;
}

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

export interface RawAxNode {
  nodeId: string;
  role: string;
  name?: string;
  value?: string;
  ignored?: boolean;
  hidden?: boolean;
  disabled?: boolean;
  focused?: boolean;
  backendDOMNodeId?: number;
  children?: RawAxNode[];
}

export interface ConsoleEntry {
  id: number;
  ts: string;
  level: "error" | "warn" | "log" | "info" | "debug";
  text: string;
  source?: string;
  line?: number;
  repeatCount?: number;
}

export interface NetworkEntry {
  reqId: string;
  method: string;
  url: string;
  status?: number;
  resourceType?: string;
  durationMs?: number;
  sizeBytes?: number;
  failed?: boolean;
}

export interface NetworkDetail extends NetworkEntry {
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  requestBody?: string;
  responseBody?: string;
}

export interface EmulationOptions {
  viewport?: { width: number; height: number; deviceScaleFactor?: number; mobile?: boolean };
  colorScheme?: "light" | "dark" | "no-preference";
  userAgent?: string;
  reset?: boolean;
}

export interface TabGroupOptions {
  action: "list" | "create" | "update" | "ungroup" | "collapse";
  groupId?: number;
  title?: string;
  color?: "grey" | "blue" | "red" | "yellow" | "green" | "pink" | "purple" | "cyan" | "orange";
  collapsed?: boolean;
  tabIds?: number[];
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
  openTab?(url: string, options?: { background?: boolean; profile?: string }): Promise<TabHandle>;
  closeTab?(tabId: string): Promise<void>;
  navigate?(
    tabId: string,
    options: { url?: string; action?: "goto" | "back" | "forward" | "reload" },
  ): Promise<{ url: string; title: string }>;
  captureAxTree?(tabId: string): Promise<RawAxNode[]>;
  screenshot?(
    tabId: string,
    options?: { format?: "png" | "jpeg" | "webp"; quality?: number; fullPage?: boolean },
  ): Promise<{ mimeType: string; base64: string; redactedRects?: number }>;
  click?(
    tabId: string,
    target: { uid?: string; selector?: string; x?: number; y?: number },
  ): Promise<void>;
  typeText?(
    tabId: string,
    target: { uid?: string; selector?: string },
    text: string,
    options?: { clearFirst?: boolean; pressEnter?: boolean },
  ): Promise<void>;
  evaluateJs?(
    tabId: string,
    expression: string,
    options?: { world?: "main" | "isolated"; timeoutMs?: number },
  ): Promise<unknown>;
  listConsole?(
    tabId: string,
    options?: { levels?: string[]; limit?: number },
  ): Promise<ConsoleEntry[]>;
  listNetwork?(
    tabId: string,
    options?: { limit?: number; statusFilter?: string },
  ): Promise<NetworkEntry[]>;
  inspectNetwork?(tabId: string, reqId: string): Promise<NetworkDetail | null>;
  emulate?(tabId: string, options: EmulationOptions): Promise<void>;
  manageTabGroup?(
    options: TabGroupOptions,
  ): Promise<{ groupId: number; title?: string; color?: string; tabIds: number[] }>;
  close?(): Promise<void>;
}
