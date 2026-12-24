import {
  type BrowserDriver,
  type Capability,
  DIA_UNSUPPORTED_CAPABILITIES,
  DriverError,
} from "./interface.js";

/**
 * Cross-OS-first priority:
 * 1. `extension-nmh` (primary live daily-driver transport across macOS, Windows, Linux)
 * 2. `applescript` (optional macOS Dia.sdef enhancer for exact profiles & sleeping tabs)
 * 3. `cdp-isolated` (cross-OS `--remote-debugging-pipe` isolated profile)
 * 4. `cdp-attach` (opt-in cross-OS loopback CDP attach; v0.1 HTTP discovery only)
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
    this.drivers = [...drivers].sort(
      (a, b) => (TIER_PRIORITY[a.tier] ?? 99) - (TIER_PRIORITY[b.tier] ?? 99),
    );
  }

  getActiveTiers(): string[] {
    return this.drivers.map((d) => d.tier);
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
      `Capability '${capability}' requires extension-nmh (v0.5) or WebSocket CDP transport (v0.5).`,
      {
        capability,
        suggestedAction: "Launch an isolated CDP session or attach the MV3 Companion Extension.",
      },
    );
  }
}
