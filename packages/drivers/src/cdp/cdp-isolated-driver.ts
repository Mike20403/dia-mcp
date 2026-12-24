import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type BrowserDriver,
  type Capability,
  type ConsoleEntry,
  DriverError,
  type EmulationOptions,
  type NetworkDetail,
  type NetworkEntry,
  type ProfileHandle,
  type RawAxNode,
  type TabHandle,
} from "../interface.js";
import { createPlatformAdapter } from "../platform/index.js";
import { CDP_LIVE_CAPABILITIES, DiaCdpLiveDriver } from "./cdp-live-driver.js";
import { CdpSession, PipeCdpTransport } from "./cdp-session.js";

const DEFAULT_DIA_EXECUTABLE = "/Applications/Dia.app/Contents/MacOS/Dia";
const USER_DATA_SUFFIX_RE = /(?:^|[/\\])User Data$/i;

export interface IsolatedLaunchArgsOptions {
  userDataDir: string;
  headless?: boolean;
  windowSize?: { width: number; height: number };
}

/**
 * Builds Chromium/Dia CLI flags for an isolated `--remote-debugging-pipe` session.
 *
 * CRITICAL GUARD: Dia appends `User Data` internally to `--user-data-dir`, so any
 * path ending in `/User Data` or `\User Data` is rejected.
 */
export function buildIsolatedLaunchArgs(options: IsolatedLaunchArgsOptions): string[] {
  const trimmed = options.userDataDir.trim();
  if (trimmed.length === 0) {
    throw new DriverError(
      "DRIVER_UNAVAILABLE",
      "userDataDir must be a non-empty path for isolated Dia launch.",
    );
  }

  const normalized = trimmed.replace(/[/\\]+$/, "");
  if (USER_DATA_SUFFIX_RE.test(normalized)) {
    throw new DriverError(
      "DRIVER_UNAVAILABLE",
      `Refusing to launch isolated Dia with userDataDir '${options.userDataDir}': Dia appends 'User Data' internally. Pass a parent directory instead.`,
    );
  }

  const args = [
    "--remote-debugging-pipe",
    `--user-data-dir=${options.userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];

  if (options.headless) {
    args.push("--headless=new");
  }

  if (options.windowSize) {
    args.push(`--window-size=${options.windowSize.width},${options.windowSize.height}`);
  }

  return args;
}

export interface IsolatedProcessHandle {
  readonly stdin: NodeJS.WritableStream | null;
  readonly stdout: NodeJS.ReadableStream | null;
  readonly pipeWrite?: NodeJS.WritableStream | null;
  readonly pipeRead?: NodeJS.ReadableStream | null;
  kill(signal?: NodeJS.Signals | number): boolean | undefined;
}

export type IsolatedSpawner = (executablePath: string, args: string[]) => IsolatedProcessHandle;

export type IsolatedSessionFactory = (
  proc: IsolatedProcessHandle,
) => CdpSession | Promise<CdpSession>;

export interface DiaIsolatedCdpDriverOptions {
  executablePath?: string;
  userDataDir?: string;
  headless?: boolean;
  windowSize?: { width: number; height: number };
  defaultTimeoutMs?: number;
  consoleBufferSize?: number;
  networkBufferSize?: number;
  spawner?: IsolatedSpawner;
  sessionFactory?: IsolatedSessionFactory;
  createTempDir?: () => Promise<string>;
  cleanupTempDir?: (dir: string) => Promise<void>;
}

function defaultSpawner(executablePath: string, args: string[]): IsolatedProcessHandle {
  const child = spawn(executablePath, args, {
    stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
  });
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    pipeWrite: child.stdio[3] as NodeJS.WritableStream | null,
    pipeRead: child.stdio[4] as NodeJS.ReadableStream | null,
    kill: (signal) => child.kill(signal),
  };
}

/**
 * Isolated CDP driver (`tier: "cdp-isolated"`) using `--remote-debugging-pipe`
 * with a dedicated (or ephemeral) `--user-data-dir`. Supports injectable process
 * spawning and `CdpSession` construction so tests never launch real Dia.
 */
export class DiaIsolatedCdpDriver implements BrowserDriver {
  readonly tier = "cdp-isolated" as const;
  readonly capabilities: ReadonlySet<Capability> = CDP_LIVE_CAPABILITIES;

  private readonly options: DiaIsolatedCdpDriverOptions;
  private readonly spawner: IsolatedSpawner;
  private readonly createTempDir: () => Promise<string>;
  private readonly cleanupTempDir: (dir: string) => Promise<void>;

  private startPromise: Promise<DiaCdpLiveDriver> | null = null;
  private liveDriver: DiaCdpLiveDriver | null = null;
  private proc: IsolatedProcessHandle | null = null;
  private ephemeralDir: string | null = null;
  private closed = false;

  constructor(options: DiaIsolatedCdpDriverOptions = {}) {
    this.options = options;
    this.spawner = options.spawner ?? defaultSpawner;
    this.createTempDir =
      options.createTempDir ?? (() => mkdtemp(join(tmpdir(), "dia-mcp-isolated-")));
    this.cleanupTempDir =
      options.cleanupTempDir ?? ((dir) => rm(dir, { recursive: true, force: true }));
  }

  get tempUserDataDir(): string | null {
    return this.ephemeralDir;
  }

  private async ensureLiveDriver(): Promise<DiaCdpLiveDriver> {
    if (this.closed) {
      throw new DriverError("DRIVER_UNAVAILABLE", "DiaIsolatedCdpDriver has been closed.");
    }
    if (this.liveDriver) {
      return this.liveDriver;
    }
    if (!this.startPromise) {
      this.startPromise = this.launch().catch((err) => {
        this.startPromise = null;
        throw err;
      });
    }
    return this.startPromise;
  }

  private async launch(): Promise<DiaCdpLiveDriver> {
    let userDataDir = this.options.userDataDir;
    let createdTemp = false;

    if (userDataDir === undefined) {
      userDataDir = await this.createTempDir();
      createdTemp = true;
    }

    let args: string[];
    try {
      args = buildIsolatedLaunchArgs({
        userDataDir,
        headless: this.options.headless,
        windowSize: this.options.windowSize,
      });
    } catch (err) {
      if (createdTemp) {
        await this.cleanupTempDir(userDataDir).catch(() => {});
      }
      throw err;
    }

    if (createdTemp) {
      this.ephemeralDir = userDataDir;
    }

    let executablePath = this.options.executablePath ?? process.env.DIA_EXECUTABLE_PATH;
    if (!executablePath) {
      try {
        const detected = await createPlatformAdapter().detectDiaInstall();
        executablePath = detected.executablePath ?? undefined;
      } catch {
        // Fallback below on macOS.
      }
    }
    if (!executablePath && process.platform === "darwin") {
      executablePath = DEFAULT_DIA_EXECUTABLE;
    }
    if (!executablePath) {
      await this.removeEphemeralDirIfAny();
      throw new DriverError(
        "DRIVER_UNAVAILABLE",
        "Could not locate Dia Browser executable. Set DIA_EXECUTABLE_PATH or install Dia Browser.",
        {
          suggestedAction:
            "Install Dia Browser or set DIA_EXECUTABLE_PATH to the Dia executable path.",
        },
      );
    }
    let proc: IsolatedProcessHandle;
    try {
      proc = this.spawner(executablePath, args);
    } catch (err) {
      await this.removeEphemeralDirIfAny();
      throw new DriverError(
        "DRIVER_UNAVAILABLE",
        `Failed to spawn isolated Dia process at '${executablePath}'.`,
        { cause: err },
      );
    }
    this.proc = proc;

    try {
      const session = this.options.sessionFactory
        ? await this.options.sessionFactory(proc)
        : this.createDefaultSession(proc);

      const live = new DiaCdpLiveDriver({
        session,
        defaultTimeoutMs: this.options.defaultTimeoutMs,
        consoleBufferSize: this.options.consoleBufferSize,
        networkBufferSize: this.options.networkBufferSize,
        profileName: "Isolated",
      });
      this.liveDriver = live;
      return live;
    } catch (err) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore teardown error
      }
      this.proc = null;
      await this.removeEphemeralDirIfAny();
      throw err;
    }
  }

  private createDefaultSession(proc: IsolatedProcessHandle): CdpSession {
    const readable = proc.pipeRead ?? proc.stdout;
    const writable = proc.pipeWrite ?? proc.stdin;
    if (!readable || !writable) {
      throw new DriverError(
        "DRIVER_UNAVAILABLE",
        "Spawned Dia process does not expose debugging pipe streams.",
      );
    }
    const transport = new PipeCdpTransport(readable, writable);
    return new CdpSession(transport, { defaultTimeoutMs: this.options.defaultTimeoutMs });
  }

  private async removeEphemeralDirIfAny(): Promise<void> {
    if (!this.ephemeralDir) return;
    const dir = this.ephemeralDir;
    this.ephemeralDir = null;
    await this.cleanupTempDir(dir).catch(() => {});
  }

  async listProfiles(): Promise<ProfileHandle[]> {
    return (await this.ensureLiveDriver()).listProfiles();
  }

  async listTabs(profile?: string): Promise<TabHandle[]> {
    return (await this.ensureLiveDriver()).listTabs(profile);
  }

  async openTab(
    url: string,
    options?: { background?: boolean; profile?: string },
  ): Promise<TabHandle> {
    return (await this.ensureLiveDriver()).openTab(url, options);
  }

  async closeTab(tabId: string): Promise<void> {
    return (await this.ensureLiveDriver()).closeTab(tabId);
  }

  async navigate(
    tabId: string,
    options: { url?: string; action?: "goto" | "back" | "forward" | "reload" },
  ): Promise<{ url: string; title: string }> {
    return (await this.ensureLiveDriver()).navigate(tabId, options);
  }

  async captureAxTree(tabId: string): Promise<RawAxNode[]> {
    return (await this.ensureLiveDriver()).captureAxTree(tabId);
  }

  async screenshot(
    tabId: string,
    options?: { format?: "png" | "jpeg" | "webp"; quality?: number; fullPage?: boolean },
  ): Promise<{ mimeType: string; base64: string; redactedRects?: number }> {
    return (await this.ensureLiveDriver()).screenshot(tabId, options);
  }

  async click(
    tabId: string,
    target: { uid?: string; selector?: string; x?: number; y?: number },
  ): Promise<void> {
    return (await this.ensureLiveDriver()).click(tabId, target);
  }

  async typeText(
    tabId: string,
    target: { uid?: string; selector?: string },
    text: string,
    options?: { clearFirst?: boolean; pressEnter?: boolean },
  ): Promise<void> {
    return (await this.ensureLiveDriver()).typeText(tabId, target, text, options);
  }

  async evaluateJs(
    tabId: string,
    expression: string,
    options?: { world?: "main" | "isolated"; timeoutMs?: number },
  ): Promise<unknown> {
    return (await this.ensureLiveDriver()).evaluateJs(tabId, expression, options);
  }

  async listConsole(
    tabId: string,
    options?: { levels?: string[]; limit?: number },
  ): Promise<ConsoleEntry[]> {
    return (await this.ensureLiveDriver()).listConsole(tabId, options);
  }

  async listNetwork(
    tabId: string,
    options?: { limit?: number; statusFilter?: string },
  ): Promise<NetworkEntry[]> {
    return (await this.ensureLiveDriver()).listNetwork(tabId, options);
  }

  async inspectNetwork(tabId: string, reqId: string): Promise<NetworkDetail | null> {
    return (await this.ensureLiveDriver()).inspectNetwork(tabId, reqId);
  }

  async emulate(tabId: string, options: EmulationOptions): Promise<void> {
    return (await this.ensureLiveDriver()).emulate(tabId, options);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    const live = this.liveDriver;
    this.liveDriver = null;
    this.startPromise = null;
    if (live) {
      await live.close().catch(() => {});
    }

    const proc = this.proc;
    this.proc = null;
    if (proc) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore teardown error
      }
    }

    await this.removeEphemeralDirIfAny();
  }
}
