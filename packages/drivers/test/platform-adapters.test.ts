import { describe, expect, it, vi } from "vitest";
import {
  LinuxPlatformAdapter,
  MacOsPlatformAdapter,
  WINDOWS_NMH_REGISTRY_KEYS,
  WindowsPlatformAdapter,
  createPlatformAdapter,
} from "../src/index.js";

describe("PlatformAdapters", () => {
  it("MacOsPlatformAdapter reports app-bundle, unix-socket, and verified ArcCore NMH paths", async () => {
    const adapter = new MacOsPlatformAdapter({
      home: "/Users/test",
      existsSyncImpl: (p) => p === "/Applications/Dia.app" || p.includes("Google/Chrome"),
      readVersionImpl: vi.fn().mockResolvedValue("1.63.0"),
    });
    expect(adapter.ipcKind).toBe("unix-socket");
    expect(adapter.getIpcAddress("/tmp/dia-mcp")).toBe("/tmp/dia-mcp/nmh.sock");
    expect(adapter.osEnhancers).toContain("applescript-dia-sdef");
    expect(adapter.gracefulQuit).toBe("sigterm");

    const install = await adapter.detectDiaInstall();
    expect(install).toMatchObject({
      present: true,
      packaging: "app-bundle",
      version: "1.63.0",
    });

    const nmh = adapter.getNativeMessagingTargets();
    expect(nmh[0]?.path).toContain("Dia/User Data/NativeMessagingHosts");
    expect(nmh[1]?.path).toContain("Google/Chrome/NativeMessagingHosts");
    expect(nmh[1]?.exists).toBe(true);
  });

  it("WindowsPlatformAdapter detects MSIX package container and correct Registry keys", async () => {
    const adapter = new WindowsPlatformAdapter({
      localAppData: "C:\\Users\\test\\AppData\\Local",
      username: "test user",
      existsSyncImpl: (p) =>
        p.endsWith("Packages") || p.includes("LocalCache\\Local\\Dia\\User Data"),
      readdirSyncImpl: () => ["Microsoft.DesktopAppInstaller_123", "TheBrowserCompany.Dia_abc123"],
    });
    expect(adapter.ipcKind).toBe("named-pipe");
    expect(adapter.getIpcAddress("C:\\ignored")).toBe("\\\\.\\pipe\\dia-mcp-test_user");
    expect(adapter.gracefulQuit).toBe("wm-close");

    const install = await adapter.detectDiaInstall();
    expect(install.present).toBe(true);
    expect(install.packaging).toBe("msix");
    expect(install.userDataDir).toContain("TheBrowserCompany.Dia_abc123");

    const targets = adapter.getNativeMessagingTargets();
    expect(targets.map((t) => t.path)).toEqual([
      WINDOWS_NMH_REGISTRY_KEYS.dia,
      WINDOWS_NMH_REGISTRY_KEYS.chrome,
    ]);
    expect(WINDOWS_NMH_REGISTRY_KEYS.dia).toContain("TheBrowserCompany\\Dia\\NativeMessagingHosts");
  });

  it("WindowsPlatformAdapter falls back to standalone layout when no MSIX package exists", async () => {
    const adapter = new WindowsPlatformAdapter({
      localAppData: "C:\\Users\\test\\AppData\\Local",
      existsSyncImpl: (p) => p.endsWith("Dia\\User Data"),
      readdirSyncImpl: () => [],
    });
    const install = await adapter.detectDiaInstall();
    expect(install.present).toBe(true);
    expect(install.packaging).toBe("standalone");
    expect(install.userDataDir).toBe("C:\\Users\\test\\AppData\\Local\\Dia\\User Data");
  });

  it("LinuxPlatformAdapter reports unix-socket and Chromium/Chrome NMH paths", async () => {
    const adapter = new LinuxPlatformAdapter({
      home: "/home/test",
      existsSyncImpl: (p) => p.includes("chromium"),
    });
    expect(adapter.ipcKind).toBe("unix-socket");
    expect((await adapter.detectDiaInstall()).packaging).toBe("none");
    const targets = adapter.getNativeMessagingTargets();
    expect(targets.map((t) => t.path)).toEqual([
      "/home/test/.config/google-chrome/NativeMessagingHosts",
      "/home/test/.config/chromium/NativeMessagingHosts",
    ]);
  });

  it("createPlatformAdapter dispatches by OS", () => {
    expect(createPlatformAdapter("darwin").platform).toBe("darwin");
    expect(createPlatformAdapter("win32").platform).toBe("win32");
    expect(createPlatformAdapter("linux").platform).toBe("linux");
  });
});
