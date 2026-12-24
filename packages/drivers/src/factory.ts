import {
  DiaAppleScriptDriver,
  type OsascriptRunner,
} from "./applescript/dia-applescript-driver.js";
import { type CdpDiscoveryOptions, DiaCdpDiscoveryDriver } from "./cdp/cdp-discovery-driver.js";
import type { BrowserDriver } from "./interface.js";

export interface DriverFactoryOptions {
  platform?: NodeJS.Platform;
  osascriptRunner?: OsascriptRunner;
  cdp?: CdpDiscoveryOptions;
}

/**
 * Selects appropriate default drivers for the current operating system:
 * - macOS (`darwin`): Tier 1 AppleScript (`Dia.sdef`) + Tier 3B CDP discovery fallback
 * - Windows (`win32`) & Linux (`linux`): Cross-OS CDP discovery driver
 */
export function createDefaultDrivers(options: DriverFactoryOptions = {}): BrowserDriver[] {
  const platform = options.platform ?? process.platform;
  const cdpDriver = new DiaCdpDiscoveryDriver(options.cdp);
  if (platform === "darwin") {
    return [new DiaAppleScriptDriver(options.osascriptRunner), cdpDriver];
  }
  return [cdpDriver];
}
