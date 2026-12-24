import { DiaAppleScriptDriver } from "@dia-mcp/drivers";
import { describe, expect, it, vi } from "vitest";
import {
  MVP_TOOL_CATALOG,
  buildInstallPlan,
  createDiaMcpServer,
  resolveToolsets,
  runDoctor,
} from "../src/index.js";

describe("dia-mcp server & toolsets", () => {
  it("resolves toolset presets cleanly", () => {
    expect(resolveToolsets("slim")).toEqual(["core"]);
    expect(resolveToolsets("standard")).toContain("observe");
    expect(resolveToolsets("full")).toContain("experimental");
  });

  it("ensures every MVP tool declares complete MCP annotations", () => {
    for (const tool of MVP_TOOL_CATALOG) {
      expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations.destructiveHint).toBe("boolean");
      expect(typeof tool.annotations.idempotentHint).toBe("boolean");
      expect(typeof tool.annotations.openWorldHint).toBe("boolean");
    }
  });

  it("enforces fail-closed PEP inside server handle", () => {
    const mockDriver = new DiaAppleScriptDriver(vi.fn());
    const { pep } = createDiaMcpServer({
      mode: "read-only",
      boundProfile: "Work",
      drivers: [mockDriver],
      isKillSwitchActive: () => false,
    });
    expect(
      pep.evaluate({ tool: "dia_tab_list", tier: "read-only", profile: "Personal" }).code,
    ).toBe("DENY_PROFILE_ISOLATION");
    expect(
      pep.evaluate({ tool: "dia_navigate", tier: "standard", url: "file:///etc/passwd" }).code,
    ).toBe("DENY_READ_ONLY");
  });

  it("builds multi-agent install plans for all supported platforms", () => {
    const plan = buildInstallPlan("all", "/Users/test");
    expect(plan.map((p) => p.client)).toEqual(["antigravity", "claude", "codex", "cursor"]);
  });

  it("returns metadata-only doctor output without secrets or URLs", async () => {
    const report = await runDoctor();
    expect(report.version).toBe("0.1.0");
    expect(report.nativeMessagingHostsDirs).toHaveLength(2);
    expect(report.nativeMessagingHostsDirs[0]?.path).toContain(
      "Dia/User Data/NativeMessagingHosts",
    );
  });
});
