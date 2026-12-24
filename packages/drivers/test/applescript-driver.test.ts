import { describe, expect, it, vi } from "vitest";
import {
  DiaAppleScriptDriver,
  DriverError,
  TransportRouter,
  buildListProfilesScript,
  buildListTabsScript,
  parseProfilesTsv,
  parseTabsTsv,
} from "../src/index.js";

describe("DiaAppleScriptDriver", () => {
  it("declares tabChar outside the tell application block to avoid DiaT collision", () => {
    for (const script of [buildListProfilesScript(), buildListTabsScript("Work")]) {
      const charIdx = script.indexOf("set tabChar to character id 9");
      const tellIdx = script.indexOf('tell application "Dia"');
      expect(charIdx).toBeGreaterThanOrEqual(0);
      expect(charIdx).toBeLessThan(tellIdx);
    }
  });

  it("parses profiles TSV and deduplicates repeated profiles across windows", () => {
    const tsv = "Work\t1\t12\nPersonal\t2\t5\nWork\t1\t12\n";
    expect(parseProfilesTsv(tsv)).toEqual([
      { name: "Work", index: 1, tabCount: 12 },
      { name: "Personal", index: 2, tabCount: 5 },
    ]);
  });

  it("parses tabs TSV including boolean flags", () => {
    const tsv = "tab-1\tWork\tGitHub\thttps://github.com\tfalse\ttrue\ttrue\tfalse\n";
    expect(parseTabsTsv(tsv)).toEqual([
      {
        id: "tab-1",
        profile: "Work",
        title: "GitHub",
        url: "https://github.com",
        loading: false,
        isFavorite: true,
        isPinned: true,
        isFocused: false,
      },
    ]);
  });

  it("uses injected OsascriptRunner without touching live Dia", async () => {
    const runner = vi
      .fn()
      .mockResolvedValueOnce("Work\t1\t3\n")
      .mockResolvedValueOnce("t1\tWork\tDocs\thttps://example.com\tfalse\tfalse\tfalse\ttrue\n");
    const driver = new DiaAppleScriptDriver(runner);

    const profiles = await driver.listProfiles();
    const tabs = await driver.listTabs("Work");

    expect(profiles).toHaveLength(1);
    expect(tabs[0]?.id).toBe("t1");
    expect(runner).toHaveBeenCalledTimes(2);
  });
});

describe("TransportRouter", () => {
  const driver = new DiaAppleScriptDriver(vi.fn());
  const router = new TransportRouter([driver]);

  it("routes supported capabilities to the lowest-privilege tier", () => {
    expect(router.resolve("profile_list").tier).toBe("applescript");
    expect(router.resolve("tab_list").tier).toBe("applescript");
  });

  it("reports Dia-unsupported CDP capabilities cleanly", () => {
    expect(() => router.resolve("resize_page")).toThrowError(DriverError);
    try {
      router.resolve("take_heapsnapshot");
    } catch (err) {
      expect((err as DriverError).code).toBe("CAPABILITY_UNSUPPORTED_ON_DIA");
    }
  });

  it("suggests extension or CDP upgrade for missing capabilities", () => {
    try {
      router.resolve("tab_groups");
    } catch (err) {
      expect((err as DriverError).code).toBe("CAPABILITY_REQUIRES_EXTENSION");
    }
    try {
      router.resolve("snapshot");
    } catch (err) {
      expect((err as DriverError).code).toBe("CAPABILITY_REQUIRES_CDP");
    }
  });
});
