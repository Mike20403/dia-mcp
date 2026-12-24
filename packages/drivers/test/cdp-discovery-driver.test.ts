import { describe, expect, it, vi } from "vitest";
import { DiaCdpDiscoveryDriver, DriverError, createDefaultDrivers } from "../src/index.js";

describe("DiaCdpDiscoveryDriver", () => {
  it("lists only page targets from /json/list", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: "p1", type: "page", title: "Example", url: "https://example.com" },
          { id: "sw1", type: "service_worker", title: "SW", url: "https://example.com/sw.js" },
        ]),
        { status: 200 },
      ),
    );

    const driver = new DiaCdpDiscoveryDriver({ port: 9333, fetchImpl: mockFetch });
    expect(driver.tier).toBe("cdp-attach");
    const tabs = await driver.listTabs("Work");
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toMatchObject({
      id: "p1",
      title: "Example",
      url: "https://example.com",
      profile: "Work",
    });
    expect(mockFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:9333/json/list",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("reports profiles count derived from CDP tabs", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ id: "p1", type: "page", url: "https://example.com" }]), {
        status: 200,
      }),
    );
    const driver = new DiaCdpDiscoveryDriver({ fetchImpl: mockFetch });
    expect(await driver.listProfiles()).toEqual([{ name: "Default", index: 1, tabCount: 1 }]);
  });

  it("throws DRIVER_UNAVAILABLE when endpoint is offline", async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const driver = new DiaCdpDiscoveryDriver({ port: 9333, fetchImpl: mockFetch });
    await expect(driver.listTabs()).rejects.toThrowError(DriverError);
  });
});

describe("createDefaultDrivers", () => {
  it("includes AppleScript enhancer + cdp-attach on macOS and cdp-attach on Windows/Linux", () => {
    expect(createDefaultDrivers({ platform: "darwin" }).map((d) => d.tier)).toEqual([
      "applescript",
      "cdp-attach",
    ]);
    expect(createDefaultDrivers({ platform: "win32" }).map((d) => d.tier)).toEqual(["cdp-attach"]);
    expect(createDefaultDrivers({ platform: "linux" }).map((d) => d.tier)).toEqual(["cdp-attach"]);
  });
});
