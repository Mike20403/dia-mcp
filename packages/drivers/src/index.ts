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
export {
  DiaIsolatedCdpDriver,
  buildIsolatedLaunchArgs,
  type DiaIsolatedCdpDriverOptions,
  type IsolatedLaunchArgsOptions,
  type IsolatedProcessHandle,
  type IsolatedSessionFactory,
  type IsolatedSpawner,
} from "./cdp/cdp-isolated-driver.js";
export {
  CDP_LIVE_CAPABILITIES,
  DiaCdpLiveDriver,
  createLoopbackCdpConnector,
  summarizePerfTrace,
  type DiaCdpLiveDriverOptions,
  type LoopbackCdpConnectorOptions,
  type PerfTraceSummary,
} from "./cdp/cdp-live-driver.js";
export {
  CdpProtocolError,
  CdpSession,
  PipeCdpTransport,
  RingBuffer,
  WebSocketCdpTransport,
  filterAliveTargets,
  type CdpErrorPayload,
  type CdpEventHandler,
  type CdpSessionOptions,
  type CdpTransport,
  type RingBufferOptions,
  type WebSocketConnectOptions,
  type WebSocketConstructor,
  type WebSocketLike,
} from "./cdp/cdp-session.js";
export { AppleScriptTabBackup, type TabBackupEntry } from "./cdp/tab-backup.js";
export {
  DiaExtensionDriver,
  type DiaExtensionDriverOptions,
  type ExtensionRpcCall,
} from "./extension/extension-driver.js";
export { createDefaultDrivers, type DriverFactoryOptions } from "./factory.js";
export {
  DIA_UNSUPPORTED_CAPABILITIES,
  DriverError,
  type BrowserDriver,
  type Capability,
  type ConsoleEntry,
  type DiaInstallInfo,
  type DiaPackaging,
  type DriverErrorCode,
  type EmulationOptions,
  type GracefulQuitMechanism,
  type IpcKind,
  type NativeMessagingTarget,
  type NetworkDetail,
  type NetworkEntry,
  type PlatformAdapter,
  type ProfileHandle,
  type RawAxNode,
  type TabGroupOptions,
  type TabHandle,
  type TransportTier,
  type WindowHandle,
} from "./interface.js";
export { FrameDecoder, MAX_IPC_MESSAGE_BYTES, encodeFrame } from "./ipc/framing.js";
export {
  LocalIpcClient,
  LocalIpcServer,
  createPairingCode,
  signHandshake,
  verifyHandshake,
  type LocalIpcClientOptions,
  type LocalIpcServerOptions,
  type RpcHandler,
} from "./ipc/local-ipc.js";
export {
  LinuxPlatformAdapter,
  MacOsPlatformAdapter,
  WINDOWS_NMH_REGISTRY_KEYS,
  WindowsPlatformAdapter,
  createPlatformAdapter,
  type LinuxAdapterOptions,
  type MacOsAdapterOptions,
  type WindowsAdapterOptions,
} from "./platform/index.js";
export { TransportRouter } from "./router.js";
