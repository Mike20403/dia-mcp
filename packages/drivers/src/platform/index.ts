import type { PlatformAdapter } from "../interface.js";
import { LinuxPlatformAdapter } from "./linux-adapter.js";
import { MacOsPlatformAdapter } from "./macos-adapter.js";
import { WindowsPlatformAdapter } from "./windows-adapter.js";

export { LinuxPlatformAdapter, type LinuxAdapterOptions } from "./linux-adapter.js";
export { MacOsPlatformAdapter, type MacOsAdapterOptions } from "./macos-adapter.js";
export {
  WINDOWS_NMH_REGISTRY_KEYS,
  WindowsPlatformAdapter,
  type WindowsAdapterOptions,
} from "./windows-adapter.js";

export function createPlatformAdapter(
  platform: NodeJS.Platform = process.platform,
): PlatformAdapter {
  if (platform === "darwin") return new MacOsPlatformAdapter();
  if (platform === "win32") return new WindowsPlatformAdapter();
  return new LinuxPlatformAdapter();
}
