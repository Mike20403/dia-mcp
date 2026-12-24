import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type DiaInstallInfo,
  type IpcKind,
  type NativeMessagingTarget,
  createPlatformAdapter,
} from "@dia-mcp/drivers";

export interface DoctorReport {
  version: string;
  platform: string;
  nodeVersion: string;
  ipcKind: IpcKind;
  ipcAddress: string;
  diaInstall: DiaInstallInfo;
  killSwitchActive: boolean;
  osEnhancers: readonly string[];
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

export function getAuditLogPath(): string {
  return process.env.DIA_AUDIT_LOG_PATH || join(getDataDir(), "audit.jsonl");
}

export async function runDoctor(): Promise<DoctorReport> {
  const adapter = createPlatformAdapter();
  const diaInstall = await adapter.detectDiaInstall();
  const supportedDrivers =
    adapter.platform === "darwin"
      ? ["applescript", "cdp-isolated", "cdp-attach"]
      : ["cdp-isolated", "cdp-attach"];
  const notes = adapter.getNotes();

  return {
    version: "0.1.0",
    platform: adapter.platform,
    nodeVersion: process.version,
    ipcKind: adapter.ipcKind,
    ipcAddress: adapter.getIpcAddress(getDataDir()),
    diaInstall,
    killSwitchActive: existsSync(getKillSwitchPath()),
    osEnhancers: adapter.osEnhancers,
    supportedDrivers,
    nativeMessagingHostsDirs: adapter.getNativeMessagingTargets(),
    ...(notes ? { notes } : {}),
  };
}
