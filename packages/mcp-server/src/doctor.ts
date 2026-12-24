import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface DoctorReport {
  version: string;
  platform: string;
  nodeVersion: string;
  diaAppPresent: boolean;
  diaVersion: string | null;
  killSwitchActive: boolean;
  nativeMessagingHostsDirs: Array<{
    path: string;
    exists: boolean;
    role: "dia-user-data" | "chrome-shared";
  }>;
}

export function getDataDir(): string {
  return process.env.PLUGIN_DATA || join(homedir(), ".dia-mcp");
}

export function getKillSwitchPath(): string {
  return join(getDataDir(), "KILL_SWITCH");
}

export async function runDoctor(): Promise<DoctorReport> {
  const diaAppPath = "/Applications/Dia.app";
  const diaAppPresent = existsSync(diaAppPath);
  let diaVersion: string | null = null;

  if (process.platform === "darwin" && diaAppPresent) {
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

  const home = homedir();
  const diaNmh = join(home, "Library/Application Support/Dia/User Data/NativeMessagingHosts");
  const chromeNmh = join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts");

  return {
    version: "0.1.0",
    platform: process.platform,
    nodeVersion: process.version,
    diaAppPresent,
    diaVersion,
    killSwitchActive: existsSync(getKillSwitchPath()),
    nativeMessagingHostsDirs: [
      { path: diaNmh, exists: existsSync(diaNmh), role: "dia-user-data" },
      { path: chromeNmh, exists: existsSync(chromeNmh), role: "chrome-shared" },
    ],
  };
}
