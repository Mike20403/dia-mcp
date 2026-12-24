import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import type { DiaInstallInfo, NativeMessagingTarget, PlatformAdapter } from "../interface.js";

export interface LinuxAdapterOptions {
  home?: string;
  existsSyncImpl?: (path: string) => boolean;
}

export class LinuxPlatformAdapter implements PlatformAdapter {
  readonly platform = "linux" as const;
  readonly ipcKind = "unix-socket" as const;
  readonly gracefulQuit = "sigterm-generic" as const;
  readonly osEnhancers = [] as const;

  private readonly home: string;
  private readonly exists: (path: string) => boolean;

  constructor(options: LinuxAdapterOptions = {}) {
    this.home = options.home ?? homedir();
    this.exists = options.existsSyncImpl ?? existsSync;
  }

  getIpcAddress(dataDir: string): string {
    return posix.join(dataDir, "nmh.sock");
  }

  async detectDiaInstall(): Promise<DiaInstallInfo> {
    return {
      present: false,
      packaging: "none",
      executablePath: null,
      userDataDir: null,
      version: null,
    };
  }

  getNativeMessagingTargets(): NativeMessagingTarget[] {
    const chromeNmh = posix.join(this.home, ".config/google-chrome/NativeMessagingHosts");
    const chromiumNmh = posix.join(this.home, ".config/chromium/NativeMessagingHosts");
    return [
      {
        kind: "filesystem",
        path: chromeNmh,
        exists: this.exists(chromeNmh),
        role: "chrome-shared",
      },
      {
        kind: "filesystem",
        path: chromiumNmh,
        exists: this.exists(chromiumNmh),
        role: "dia-user-data",
      },
    ];
  }

  getNotes(): string | undefined {
    return "Dia Browser has no official Linux build yet; CDP attach discovery and Native Messaging target Chromium/Chrome.";
  }
}
