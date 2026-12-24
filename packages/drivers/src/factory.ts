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
 * Selects default v0.1 drivers for the current operating system.
 * `extension-nmh` (primary cross-OS live transport) and `cdp-isolated` land in v0.5.
 */
export function createDefaultDrivers(options: DriverFactoryOptions = {}): BrowserDriver[] {
  const platform = options.platform ?? process.platform;
  const cdpDriver = new DiaCdpDiscoveryDriver(options.cdp);
  if (platform === "darwin") {
    return [new DiaAppleScriptDriver(options.osascriptRunner), cdpDriver];
  }
  return [cdpDriver];
}
