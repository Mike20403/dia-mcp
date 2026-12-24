import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ToolRuntimeContext, registerDiaTool } from "./context.js";

export function registerSessionTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(server, "dia_session_status", {}, async () => {
    const started = Date.now();
    const decision = ctx.enforce({ tool: "dia_session_status", tier: "read-only" });
    ctx.auditJson({
      tool: "dia_session_status",
      transport: "internal",
      args: {},
      decision: decision.allowed ? "ALLOW" : "DENY",
      ruleMatched: decision.ruleMatched,
      durationMs: Date.now() - started,
    });
    return ctx.jsonResult(
      {
        allowed: decision.allowed,
        code: decision.code,
        mode: ctx.pep.getMode(),
        boundProfile: ctx.pep.getBoundProfile() ?? null,
        activeTiers: ctx.router.getActiveTiers(),
        preset: ctx.preset,
        activeToolsets: [...ctx.activeToolsets],
        activeTabId: ctx.activeTabId ?? null,
        killSwitchActive: ctx.isKillSwitchActive(),
      },
      !decision.allowed,
    );
  });

  registerDiaTool(
    server,
    "dia_session_connect",
    {
      profile: z.string().optional(),
      tabId: z.string().optional(),
    },
    async ({ profile, tabId }) => {
      const started = Date.now();
      const targetProfile = profile ?? ctx.pep.getBoundProfile();
      const decision = ctx.enforce({
        tool: "dia_session_connect",
        tier: "standard",
        profile: targetProfile,
      });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_session_connect",
          profile: targetProfile,
          transport: "internal",
          args: { profile: targetProfile, tabId },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      try {
        const driver = ctx.router.resolve("tab_list");
        const tabs = await driver.listTabs(targetProfile);
        if (tabId) {
          ctx.activeTabId = tabId;
        } else if (!ctx.activeTabId && tabs[0]) {
          ctx.activeTabId = tabs[0].id;
        }
        ctx.auditJson({
          tool: "dia_session_connect",
          profile: targetProfile,
          transport: driver.tier,
          args: { profile: targetProfile, activeTabId: ctx.activeTabId, tabCount: tabs.length },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({
          connected: true,
          transport: driver.tier,
          profile: targetProfile ?? null,
          activeTabId: ctx.activeTabId ?? null,
          tabCount: tabs.length,
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_session_launch_isolated",
    {
      profile: z.string().optional(),
      initialUrl: z.string().optional(),
    },
    async ({ profile, initialUrl }) => {
      const started = Date.now();
      const targetProfile = profile ?? ctx.pep.getBoundProfile();
      const decision = ctx.enforce({
        tool: "dia_session_launch_isolated",
        tier: "standard",
        profile: targetProfile,
        url: initialUrl,
        allowAboutBlank: true,
        allowLocalhost: true,
      });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_session_launch_isolated",
          profile: targetProfile,
          transport: "internal",
          args: { profile: targetProfile, initialUrl },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      const activeTiers = ctx.router.getActiveTiers();
      if (!activeTiers.includes("cdp-isolated")) {
        ctx.auditJson({
          tool: "dia_session_launch_isolated",
          profile: targetProfile,
          transport: "internal",
          args: { profile: targetProfile, reason: "no-isolated-driver" },
          decision: "DENY",
          ruleMatched: "driver.cdp-isolated-missing",
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(
          {
            error: "DRIVER_UNAVAILABLE",
            message: "No 'cdp-isolated' driver is configured on this server.",
            suggestedAction:
              "Provide a DiaIsolatedCdpDriver instance in server options to launch an isolated session.",
          },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("tab_open");
        const tab = initialUrl
          ? await driver.openTab?.(initialUrl, { background: false, profile: targetProfile })
          : undefined;
        const tabs = await driver.listTabs(targetProfile);
        if (tab) {
          ctx.activeTabId = tab.id;
        } else if (tabs[0]) {
          ctx.activeTabId = tabs[0].id;
        }
        ctx.auditJson({
          tool: "dia_session_launch_isolated",
          profile: targetProfile,
          transport: driver.tier,
          args: { profile: targetProfile, activeTabId: ctx.activeTabId, tabCount: tabs.length },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({
          launched: true,
          transport: driver.tier,
          activeTabId: ctx.activeTabId ?? null,
          tabCount: tabs.length,
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(server, "dia_session_close", {}, async () => {
    const started = Date.now();
    const decision = ctx.enforce({ tool: "dia_session_close", tier: "standard" });
    if (!decision.allowed) {
      ctx.auditJson({
        tool: "dia_session_close",
        transport: "internal",
        args: {},
        decision: "DENY",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });
      return ctx.jsonResult(decision, true);
    }

    const closedDrivers: string[] = [];
    const seen = new Set<object>();
    for (const cap of ["tab_list", "snapshot", "tab_groups"] as const) {
      try {
        const driver = ctx.router.resolve(cap);
        if (!seen.has(driver) && driver.close) {
          seen.add(driver);
          await driver.close();
          closedDrivers.push(driver.tier);
        }
      } catch {
        // Ignore missing capabilities during teardown.
      }
    }

    ctx.activeTabId = undefined;
    ctx.lastSnapshot = undefined;
    ctx.snapshots.clear();
    ctx.networkMocks.clear();
    ctx.taint.clear();

    ctx.auditJson({
      tool: "dia_session_close",
      transport: "internal",
      args: { closedDrivers },
      decision: "ALLOW",
      ruleMatched: decision.ruleMatched,
      durationMs: Date.now() - started,
    });

    return ctx.jsonResult({
      closed: true,
      closedDrivers,
    });
  });

  registerDiaTool(server, "dia_profile_list", {}, async () => {
    const started = Date.now();
    const decision = ctx.enforce({ tool: "dia_profile_list", tier: "read-only" });
    if (!decision.allowed) {
      ctx.auditJson({
        tool: "dia_profile_list",
        transport: "internal",
        args: {},
        decision: "DENY",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });
      return ctx.jsonResult(decision, true);
    }
    try {
      const driver = ctx.router.resolve("profile_list");
      const allProfiles = await driver.listProfiles();
      const bound = ctx.pep.getBoundProfile();
      const profiles = bound ? allProfiles.filter((p) => p.name === bound) : allProfiles;
      ctx.auditJson({
        tool: "dia_profile_list",
        transport: driver.tier,
        args: { count: profiles.length },
        decision: "ALLOW",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });
      return ctx.jsonResult({ profiles });
    } catch (err) {
      return ctx.errorResult(err);
    }
  });

  registerDiaTool(
    server,
    "dia_tab_list",
    {
      profile: z.string().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    async ({ profile, limit }) => {
      const started = Date.now();
      const targetProfile = profile ?? ctx.pep.getBoundProfile();
      const decision = ctx.enforce({
        tool: "dia_tab_list",
        tier: "read-only",
        profile: targetProfile,
      });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_tab_list",
          profile: targetProfile,
          transport: "internal",
          args: { profile: targetProfile, limit },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }
      try {
        const driver = ctx.router.resolve("tab_list");
        const tabs = (await driver.listTabs(targetProfile)).slice(0, limit ?? 50);
        ctx.auditJson({
          tool: "dia_tab_list",
          profile: targetProfile,
          transport: driver.tier,
          args: { profile: targetProfile, count: tabs.length },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult({ tabs }, "dia://local-tabs", targetProfile);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );
}
