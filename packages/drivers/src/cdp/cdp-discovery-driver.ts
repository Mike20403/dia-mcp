import {
  type BrowserDriver,
  type Capability,
  DriverError,
  type ProfileHandle,
  type TabHandle,
} from "../interface.js";

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

interface CdpTarget {
  id: string;
  title?: string;
  url?: string;
  type?: string;
}

export interface CdpDiscoveryOptions {
  host?: string;
  port?: number;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

const CDP_DISCOVERY_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  "profile_list",
  "tab_list",
]);

/**
 * Cross-OS read/discovery slice of `cdp-attach` (macOS, Windows, Linux).
 *
 * v0.1 scope: performs HTTP `GET /json/list` target discovery ONLY (no WebSocket CDP yet,
 * and Chromium's `/json/list` does not expose Dia profile names, so `listProfiles()` reports
 * `"Default"`). Full WebSocket CDP page control lands in v0.5.
 */
export class DiaCdpDiscoveryDriver implements BrowserDriver {
  readonly tier = "cdp-attach" as const;
  readonly capabilities = CDP_DISCOVERY_CAPABILITIES;
  private readonly host: string;
  private readonly port: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: CdpDiscoveryOptions = {}) {
    this.host = options.host ?? process.env.DIA_CDP_HOST ?? "127.0.0.1";
    const envPort = Number.parseInt(process.env.DIA_CDP_PORT ?? "", 10);
    this.port = options.port ?? (Number.isInteger(envPort) && envPort > 0 ? envPort : 9333);
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  getEndpoint(): string {
    return `http://${this.host}:${this.port}`;
  }

  private async fetchTargets(): Promise<CdpTarget[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.getEndpoint()}/json/list`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new DriverError(
          "DRIVER_UNAVAILABLE",
          `CDP endpoint returned HTTP ${res.status} at ${this.getEndpoint()}.`,
        );
      }
      const data = (await res.json()) as unknown;
      return Array.isArray(data) ? (data as CdpTarget[]) : [];
    } catch (err) {
      if (err instanceof DriverError) throw err;
      throw new DriverError(
        "DRIVER_UNAVAILABLE",
        `No Dia CDP endpoint listening at ${this.getEndpoint()}. Start Dia with --remote-debugging-port=${this.port} or use the extension-nmh / AppleScript enhancer.`,
        { cause: err },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async listProfiles(): Promise<ProfileHandle[]> {
    const tabs = await this.listTabs();
    return [{ name: "Default", index: 1, tabCount: tabs.length }];
  }

  async listTabs(profile?: string): Promise<TabHandle[]> {
    const targets = await this.fetchTargets();
    const profileName = profile || "Default";
    return targets
      .filter((t) => (t.type ?? "page") === "page")
      .map((t) => ({
        id: t.id,
        title: t.title ?? "",
        url: t.url ?? "",
        profile: profileName,
        loading: false,
        isFavorite: false,
        isPinned: false,
        isFocused: false,
      }));
  }
}
