import {
  type BrowserDriver,
  type Capability,
  DIA_UNSUPPORTED_CAPABILITIES,
  DriverError,
  type TransportTier,
} from "./interface.js";

/**
 * Cross-OS-first priority:
 * 1. `extension-nmh` (primary live daily-driver transport across macOS, Windows, Linux)
 * 2. `applescript` (optional macOS Dia.sdef enhancer for exact profiles & sleeping tabs)
 * 3. `cdp-isolated` (cross-OS `--remote-debugging-pipe` isolated profile)
 * 4. `cdp-attach` (opt-in cross-OS loopback WebSocket CDP attach)
 */
const TIER_PRIORITY: Readonly<Record<string, number>> = {
  "extension-nmh": 1,
  applescript: 2,
  "cdp-isolated": 3,
  "cdp-attach": 4,
};

export class TransportRouter {
  private readonly drivers: BrowserDriver[];

  constructor(drivers: BrowserDriver[]) {
    this.drivers = [...drivers];
    this.sortDrivers();
  }

  private sortDrivers(): void {
    this.drivers.sort((a, b) => (TIER_PRIORITY[a.tier] ?? 99) - (TIER_PRIORITY[b.tier] ?? 99));
  }

  getActiveTiers(): string[] {
    return this.drivers.map((d) => d.tier);
  }

  hasTier(tier: TransportTier): boolean {
    return this.drivers.some((d) => d.tier === tier);
  }

  getDriverByTier(tier: TransportTier): BrowserDriver | undefined {
    return this.drivers.find((d) => d.tier === tier);
  }

  registerDriver(driver: BrowserDriver): void {
    const existingIdx = this.drivers.findIndex((d) => d.tier === driver.tier);
    if (existingIdx !== -1) {
      this.drivers.splice(existingIdx, 1, driver);
    } else {
      this.drivers.push(driver);
    }
    this.sortDrivers();
  }

  unregisterTier(tier: TransportTier): boolean {
    const idx = this.drivers.findIndex((d) => d.tier === tier);
    if (idx === -1) return false;
    this.drivers.splice(idx, 1);
    return true;
  }

  resolve(capability: Capability): BrowserDriver {
    const unsupportedReason = DIA_UNSUPPORTED_CAPABILITIES[capability];
    if (unsupportedReason) {
      throw new DriverError("CAPABILITY_UNSUPPORTED_ON_DIA", unsupportedReason, {
        capability,
      });
    }

    const driver = this.drivers.find((d) => d.capabilities.has(capability));
    if (driver) return driver;

    if (capability === "tab_groups") {
      throw new DriverError(
        "CAPABILITY_REQUIRES_EXTENSION",
        `Capability '${capability}' requires the Dia MV3 Companion Extension (extension-nmh).`,
        {
          capability,
          suggestedAction: "Install packages/extension and enable Native Messaging mode.",
        },
      );
    }

    throw new DriverError(
      "CAPABILITY_REQUIRES_CDP",
      `Capability '${capability}' requires a live WebSocket CDP driver or the MV3 Companion Extension.`,
      {
        capability,
        suggestedAction:
          "Start Dia with --remote-debugging-port=9222, call dia_session_launch_isolated, or attach the MV3 Companion Extension.",
      },
    );
  }
}
