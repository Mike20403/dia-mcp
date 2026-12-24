import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface NativeMessagingTarget {
  path: string;
  exists: boolean;
  role: "dia-user-data" | "chrome-shared" | "windows-registry";
}

export interface DoctorReport {
  version: string;
  platform: string;
  nodeVersion: string;
  diaAppPresent: boolean;
  diaVersion: string | null;
  killSwitchActive: boolean;
  supportedDrivers: string[];
  nativeMessagingHostsDirs: NativeMessagingTarget[];
  notes?: string;
}

export function getDataDir(): string {
  return process.env.PLUGIN_DATA || join(homedir(), ".dia-mcp");
}

export function getKillSwitchPath(): string {
  return join(getDataDir(), "KILL_SWITCH");
}

export async function runDoctor(): Promise<DoctorReport> {
  const platform = process.platform;
  const home = homedir();
  let diaAppPresent = false;
  let diaVersion: string | null = null;
  let notes: string | undefined;
  let nativeMessagingHostsDirs: NativeMessagingTarget[] = [];
  let supportedDrivers: string[] = ["cdp-live"];

  if (platform === "darwin") {
    supportedDrivers = ["applescript", "cdp-live"];
    const diaAppPath = "/Applications/Dia.app";
    diaAppPresent = existsSync(diaAppPath);
    if (diaAppPresent) {
      try {
        const { stdout } = await execFileAsync("defaults", [
          "read",
          join(diaAppPath, "Contents/Info.plist"),
          "CFBundleShortVersionString",
        ]);
        diaVersion = stdout.trim() || null;
      } catch {
        diaVersion = null;
      }
    }
    const diaNmh = join(home, "Library/Application Support/Dia/User Data/NativeMessagingHosts");
    const chromeNmh = join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts");
    nativeMessagingHostsDirs = [
      { path: diaNmh, exists: existsSync(diaNmh), role: "dia-user-data" },
      { path: chromeNmh, exists: existsSync(chromeNmh), role: "chrome-shared" },
    ];
  } else if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    const candidates = [
      join(localAppData, "Dia", "Application", "dia.exe"),
      join(localAppData, "Programs", "Dia", "Dia.exe"),
    ];
    diaAppPresent = candidates.some((p) => existsSync(p));
    nativeMessagingHostsDirs = [
      {
        path: "HKCU\\Software\\Dia\\NativeMessagingHosts\\io.github.mike20403.dia_mcp",
        exists: false,
        role: "windows-registry",
      },
      {
        path: "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\io.github.mike20403.dia_mcp",
        exists: false,
        role: "windows-registry",
      },
    ];
    notes =
      "Windows uses Tier 2 Native Messaging or Tier 3 CDP discovery (AppleScript is macOS-only).";
  } else {
    const chromeNmh = join(home, ".config/google-chrome/NativeMessagingHosts");
    const chromiumNmh = join(home, ".config/chromium/NativeMessagingHosts");
    nativeMessagingHostsDirs = [
      { path: chromeNmh, exists: existsSync(chromeNmh), role: "chrome-shared" },
      { path: chromiumNmh, exists: existsSync(chromiumNmh), role: "dia-user-data" },
    ];
    notes =
      "Dia Browser has no official Linux build yet; CDP discovery and Native Messaging work with Chromium/Chrome.";
  }

  return {
    version: "0.1.0",
    platform,
    nodeVersion: process.version,
    diaAppPresent,
    diaVersion,
    killSwitchActive: existsSync(getKillSwitchPath()),
    supportedDrivers,
    nativeMessagingHostsDirs,
    ...(notes ? { notes } : {}),
  };
}
