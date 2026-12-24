import {
  DiaAppleScriptDriver,
  type OsascriptRunner,
} from "./applescript/dia-applescript-driver.js";
import {
  DiaCdpLiveDriver,
  type LoopbackCdpConnectorOptions,
  createLoopbackCdpConnector,
} from "./cdp/cdp-live-driver.js";
import type { BrowserDriver } from "./interface.js";

export interface DriverFactoryOptions {
  platform?: NodeJS.Platform;
  osascriptRunner?: OsascriptRunner;
  cdp?: LoopbackCdpConnectorOptions;
}

/**
 * Selects default drivers for the current operating system.
 * `cdp-attach` uses a lazy WebSocket connector (zero network I/O at construction).
 */
export function createDefaultDrivers(options: DriverFactoryOptions = {}): BrowserDriver[] {
  const platform = options.platform ?? process.platform;
  const cdpDriver = new DiaCdpLiveDriver({
    connectWs: createLoopbackCdpConnector(options.cdp),
  });
  if (platform === "darwin") {
    return [new DiaAppleScriptDriver(options.osascriptRunner), cdpDriver];
  }
  return [cdpDriver];
}
