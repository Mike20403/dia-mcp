export {
  DiaAppleScriptDriver,
  buildListProfilesScript,
  buildListTabsScript,
  defaultOsascriptRunner,
  parseProfilesTsv,
  parseTabsTsv,
  type OsascriptRunner,
} from "./applescript/dia-applescript-driver.js";
export {
  DiaCdpDiscoveryDriver,
  type CdpDiscoveryOptions,
  type FetchLike,
} from "./cdp/cdp-discovery-driver.js";
export { createDefaultDrivers, type DriverFactoryOptions } from "./factory.js";
export {
  DIA_UNSUPPORTED_CAPABILITIES,
  DriverError,
  type BrowserDriver,
  type Capability,
  type DriverErrorCode,
  type ProfileHandle,
  type TabHandle,
  type TransportTier,
  type WindowHandle,
} from "./interface.js";
export { TransportRouter } from "./router.js";
