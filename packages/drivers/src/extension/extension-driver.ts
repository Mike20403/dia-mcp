import type {
  BrowserDriver,
  Capability,
  ConsoleEntry,
  EmulationOptions,
  NetworkDetail,
  NetworkEntry,
  ProfileHandle,
  RawAxNode,
  TabGroupOptions,
  TabHandle,
} from "../interface.js";

export type ExtensionRpcCall = (method: string, params?: unknown) => Promise<unknown>;

export interface DiaExtensionDriverOptions {
  rpcCall: ExtensionRpcCall;
  close?: () => Promise<void>;
}

const EXTENSION_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  "profile_list",
  "tab_list",
  "tab_open",
  "tab_close",
  "window_manage",
  "snapshot",
  "interact",
  "screenshot",
  "console",
  "network",
  "tab_groups",
]);

export class DiaExtensionDriver implements BrowserDriver {
  readonly tier = "extension-nmh" as const;
  readonly capabilities: ReadonlySet<Capability> = EXTENSION_CAPABILITIES;

  private readonly rpcCall: ExtensionRpcCall;
  private readonly closeHook: (() => Promise<void>) | undefined;

  constructor(options: DiaExtensionDriverOptions) {
    this.rpcCall = options.rpcCall;
    this.closeHook = options.close;
  }

  async listProfiles(): Promise<ProfileHandle[]> {
    return (await this.rpcCall("listProfiles")) as ProfileHandle[];
  }

  async listTabs(profile?: string): Promise<TabHandle[]> {
    return (await this.rpcCall("listTabs", profile ? { profile } : undefined)) as TabHandle[];
  }

  async openTab(
    url: string,
    options?: { background?: boolean; profile?: string },
  ): Promise<TabHandle> {
    return (await this.rpcCall("openTab", { url, ...options })) as TabHandle;
  }

  async closeTab(tabId: string): Promise<void> {
    await this.rpcCall("closeTab", { tabId });
  }

  async navigate(
    tabId: string,
    options: { url?: string; action?: "goto" | "back" | "forward" | "reload" },
  ): Promise<{ url: string; title: string }> {
    return (await this.rpcCall("navigate", { tabId, ...options })) as {
      url: string;
      title: string;
    };
  }

  async captureAxTree(tabId: string): Promise<RawAxNode[]> {
    return (await this.rpcCall("captureAxTree", { tabId })) as RawAxNode[];
  }

  async screenshot(
    tabId: string,
    options?: { format?: "png" | "jpeg" | "webp"; quality?: number; fullPage?: boolean },
  ): Promise<{ mimeType: string; base64: string; redactedRects?: number }> {
    return (await this.rpcCall("screenshot", { tabId, ...options })) as {
      mimeType: string;
      base64: string;
      redactedRects?: number;
    };
  }

  async click(
    tabId: string,
    target: { uid?: string; selector?: string; x?: number; y?: number },
  ): Promise<void> {
    await this.rpcCall("click", { tabId, target });
  }

  async typeText(
    tabId: string,
    target: { uid?: string; selector?: string },
    text: string,
    options?: { clearFirst?: boolean; pressEnter?: boolean },
  ): Promise<void> {
    await this.rpcCall("typeText", { tabId, target, text, ...options });
  }

  async evaluateJs(
    tabId: string,
    expression: string,
    options?: { world?: "main" | "isolated"; timeoutMs?: number },
  ): Promise<unknown> {
    return await this.rpcCall("evaluateJs", { tabId, expression, ...options });
  }

  async listConsole(
    tabId: string,
    options?: { levels?: string[]; limit?: number },
  ): Promise<ConsoleEntry[]> {
    return (await this.rpcCall("listConsole", { tabId, ...options })) as ConsoleEntry[];
  }

  async listNetwork(
    tabId: string,
    options?: { limit?: number; statusFilter?: string },
  ): Promise<NetworkEntry[]> {
    return (await this.rpcCall("listNetwork", { tabId, ...options })) as NetworkEntry[];
  }

  async inspectNetwork(tabId: string, reqId: string): Promise<NetworkDetail | null> {
    return (await this.rpcCall("inspectNetwork", { tabId, reqId })) as NetworkDetail | null;
  }

  async emulate(tabId: string, options: EmulationOptions): Promise<void> {
    await this.rpcCall("emulate", { tabId, ...options });
  }

  async manageTabGroup(
    options: TabGroupOptions,
  ): Promise<{ groupId: number; title?: string; color?: string; tabIds: number[] }> {
    return (await this.rpcCall("manageTabGroup", options)) as {
      groupId: number;
      title?: string;
      color?: string;
      tabIds: number[];
    };
  }

  async close(): Promise<void> {
    if (this.closeHook) {
      await this.closeHook();
    }
  }
}
