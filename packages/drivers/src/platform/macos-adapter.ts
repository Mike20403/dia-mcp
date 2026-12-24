import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { promisify } from "node:util";
import type { DiaInstallInfo, NativeMessagingTarget, PlatformAdapter } from "../interface.js";

const execFileAsync = promisify(execFile);

export interface MacOsAdapterOptions {
  home?: string;
  existsSyncImpl?: (path: string) => boolean;
  readVersionImpl?: (plistPath: string) => Promise<string | null>;
}

const defaultReadPlistVersion = async (plistPath: string): Promise<string | null> => {
  if (process.platform !== "darwin") return null;
  try {
    const { stdout } = await execFileAsync("defaults", [
      "read",
      plistPath,
      "CFBundleShortVersionString",
    ]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
};

export class MacOsPlatformAdapter implements PlatformAdapter {
  readonly platform = "darwin" as const;
  readonly ipcKind = "unix-socket" as const;
  readonly gracefulQuit = "sigterm" as const;
  readonly osEnhancers = ["applescript-dia-sdef"] as const;

  private readonly home: string;
  private readonly exists: (path: string) => boolean;
  private readonly readVersion: (plistPath: string) => Promise<string | null>;

  constructor(options: MacOsAdapterOptions = {}) {
    this.home = options.home ?? homedir();
    this.exists = options.existsSyncImpl ?? existsSync;
    this.readVersion = options.readVersionImpl ?? defaultReadPlistVersion;
  }

  getIpcAddress(dataDir: string): string {
    return posix.join(dataDir, "nmh.sock");
  }

  async detectDiaInstall(): Promise<DiaInstallInfo> {
    const appPath = "/Applications/Dia.app";
    const userDataDir = posix.join(this.home, "Library/Application Support/Dia/User Data");
    const present = this.exists(appPath);
    const version = present
      ? await this.readVersion(posix.join(appPath, "Contents/Info.plist"))
      : null;
    return {
      present,
      packaging: present ? "app-bundle" : "none",
      executablePath: present ? posix.join(appPath, "Contents/MacOS/Dia") : null,
      userDataDir: this.exists(userDataDir) ? userDataDir : null,
      version,
    };
  }

  getNativeMessagingTargets(): NativeMessagingTarget[] {
    const diaNmh = posix.join(
      this.home,
      "Library/Application Support/Dia/User Data/NativeMessagingHosts",
    );
    const chromeNmh = posix.join(
      this.home,
      "Library/Application Support/Google/Chrome/NativeMessagingHosts",
    );
    return [
      { kind: "filesystem", path: diaNmh, exists: this.exists(diaNmh), role: "dia-user-data" },
      {
        kind: "filesystem",
        path: chromeNmh,
        exists: this.exists(chromeNmh),
        role: "chrome-shared",
      },
    ];
  }

  getNotes(): string | undefined {
    return "macOS supports the optional Dia.sdef AppleScript enhancer for exact profile names and sleeping/pinned tab topology.";
  }
}
