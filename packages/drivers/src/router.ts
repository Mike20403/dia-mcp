import {
  type BrowserDriver,
  type Capability,
  DIA_UNSUPPORTED_CAPABILITIES,
  DriverError,
} from "./interface.js";

const TIER_PRIORITY: Readonly<Record<string, number>> = {
  applescript: 1,
  "extension-nmh": 2,
  "cdp-isolated": 3,
  "cdp-live": 4,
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
        `Capability '${capability}' requires the Dia MV3 Companion Extension (Tier 2).`,
        {
          capability,
          suggestedAction: "Install packages/extension and enable Native Messaging mode.",
        },
      );
    }

    throw new DriverError(
      "CAPABILITY_REQUIRES_CDP",
      `Capability '${capability}' requires Tier 2 Extension or Tier 3 CDP transport.`,
      {
        capability,
        suggestedAction: "Launch an isolated CDP session or attach the MV3 Companion Extension.",
      },
    );
  }
}
