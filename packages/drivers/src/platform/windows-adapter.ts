import { existsSync, readdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { win32 } from "node:path";
import type { DiaInstallInfo, NativeMessagingTarget, PlatformAdapter } from "../interface.js";

const HOST_NAME = "io.github.mike20403.dia_mcp";

export const WINDOWS_NMH_REGISTRY_KEYS = {
  dia: `HKCU\\Software\\TheBrowserCompany\\Dia\\NativeMessagingHosts\\${HOST_NAME}`,
  chrome: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
} as const;

export interface WindowsAdapterOptions {
  home?: string;
  localAppData?: string;
  username?: string;
  existsSyncImpl?: (path: string) => boolean;
  readdirSyncImpl?: (path: string) => string[];
}

export class WindowsPlatformAdapter implements PlatformAdapter {
  readonly platform = "win32" as const;
  readonly ipcKind = "named-pipe" as const;
  readonly gracefulQuit = "wm-close" as const;
  readonly osEnhancers = [] as const;

  private readonly localAppData: string;
  private readonly username: string;
  private readonly exists: (path: string) => boolean;
  private readonly readdir: (path: string) => string[];

  constructor(options: WindowsAdapterOptions = {}) {
    const home = options.home ?? homedir();
    this.localAppData =
      options.localAppData ?? process.env.LOCALAPPDATA ?? win32.join(home, "AppData", "Local");
    let resolvedUser = "user";
    try {
      resolvedUser = options.username ?? userInfo().username;
    } catch {
      resolvedUser = options.username ?? "user";
    }
    this.username = resolvedUser.replace(/[^a-zA-Z0-9._-]/g, "_");
    this.exists = options.existsSyncImpl ?? existsSync;
    this.readdir =
      options.readdirSyncImpl ??
      ((dir) => {
        try {
          return readdirSync(dir);
        } catch {
          return [];
        }
      });
  }

  getIpcAddress(_dataDir: string): string {
    return `\\\\.\\pipe\\dia-mcp-${this.username}`;
  }

  async detectDiaInstall(): Promise<DiaInstallInfo> {
    // Primary packaging: MSIX container (matches The Browser Company's Arc/Dia Windows layout)
    const packagesDir = win32.join(this.localAppData, "Packages");
    const packageEntries = this.exists(packagesDir) ? this.readdir(packagesDir) : [];
    const diaPkg = packageEntries.find((entry) => entry.startsWith("TheBrowserCompany.Dia_"));

    if (diaPkg) {
      const userDataDir = win32.join(
        packagesDir,
        diaPkg,
        "LocalCache",
        "Local",
        "Dia",
        "User Data",
      );
      const aliasExe = win32.join(this.localAppData, "Microsoft", "WindowsApps", "Dia.exe");
      return {
        present: true,
        packaging: "msix",
        executablePath: this.exists(aliasExe) ? aliasExe : null,
        userDataDir: this.exists(userDataDir) ? userDataDir : null,
        version: null,
      };
    }

    // Fallback: standalone executable / non-MSIX layout
    const standaloneUserData = win32.join(this.localAppData, "Dia", "User Data");
    const exeCandidates = [
      win32.join(this.localAppData, "Dia", "Application", "Dia.exe"),
      win32.join(this.localAppData, "Programs", "Dia", "Dia.exe"),
    ];
    const foundExe = exeCandidates.find((p) => this.exists(p)) ?? null;
    const foundData = this.exists(standaloneUserData) ? standaloneUserData : null;

    if (foundExe || foundData) {
      return {
        present: true,
        packaging: "standalone",
        executablePath: foundExe,
        userDataDir: foundData,
        version: null,
      };
    }

    return {
      present: false,
      packaging: "none",
      executablePath: null,
      userDataDir: null,
      version: null,
    };
  }

  getNativeMessagingTargets(): NativeMessagingTarget[] {
    return [
      {
        kind: "windows-registry",
        path: WINDOWS_NMH_REGISTRY_KEYS.dia,
        exists: false,
        role: "windows-registry-dia",
      },
      {
        kind: "windows-registry",
        path: WINDOWS_NMH_REGISTRY_KEYS.chrome,
        exists: false,
        role: "windows-registry-chrome",
      },
    ];
  }

  getNotes(): string | undefined {
    return "Windows uses MSIX container detection (TheBrowserCompany.Dia_*) with standalone fallback, Registry Native Messaging keys, and Named Pipe IPC (pending live Windows verification; see docs/facts/dia-windows.md).";
  }
}
