import { HashChainAuditLog } from "@dia-mcp/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolRuntimeContext } from "./tools/context.js";

export function registerResources(server: McpServer, ctx: ToolRuntimeContext): void {
  server.registerResource(
    "session-state",
    "dia://session/state",
    {
      title: "Dia MCP Session State",
      description:
        "Active policy mode, profile lock, transport tiers, toolsets, and kill-switch status.",
      mimeType: "application/json",
    },
    async (uri) => {
      const state = {
        mode: ctx.pep.getMode(),
        boundProfile: ctx.pep.getBoundProfile() ?? null,
        activeTiers: ctx.router.getActiveTiers(),
        preset: ctx.preset,
        activeToolsets: [...ctx.activeToolsets],
        activeTabId: ctx.activeTabId ?? null,
        killSwitchActive: ctx.isKillSwitchActive(),
        auditEntries: ctx.audit.getEntries().length,
        taintedOrigins: ctx.taint.getTaintedOrigins().map((r) => ({
          origin: r.origin,
          sensitivity: r.sensitivity,
        })),
        networkMockCount: ctx.networkMocks.size,
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(state, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "tabs",
    "dia://tabs",
    {
      title: "Open Dia Tabs",
      description:
        "Open Dia Browser tabs scoped to the active profile lock and wrapped in untrusted-content framing.",
      mimeType: "text/plain",
    },
    async (uri) => {
      const profile = ctx.pep.getBoundProfile();
      const decision = ctx.enforce({ tool: "dia_tab_list", tier: "read-only", profile });
      if (!decision.allowed) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(decision, null, 2),
            },
          ],
        };
      }
      try {
        const driver = ctx.router.resolve("tab_list");
        const tabs = await driver.listTabs(profile);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/plain",
              text: ctx.framer.frame(JSON.stringify({ tabs }, null, 2), {
                origin: "dia://local-tabs",
                profile,
              }),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({ error: message }, null, 2),
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "profiles",
    "dia://profiles",
    {
      title: "Dia Profiles",
      description: "Available Dia Browser profiles scoped to the active profile lock.",
      mimeType: "application/json",
    },
    async (uri) => {
      const decision = ctx.enforce({ tool: "dia_profile_list", tier: "read-only" });
      if (!decision.allowed) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(decision, null, 2),
            },
          ],
        };
      }
      try {
        const driver = ctx.router.resolve("profile_list");
        const allProfiles = await driver.listProfiles();
        const bound = ctx.pep.getBoundProfile();
        const profiles = bound ? allProfiles.filter((p) => p.name === bound) : allProfiles;
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({ profiles }, null, 2),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({ error: message }, null, 2),
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "audit-recent",
    "dia://audit/recent",
    {
      title: "Recent Audit Log Entries",
      description:
        "Last 50 hash-chained audit entries recorded during this session along with chain verification status.",
      mimeType: "application/json",
    },
    async (uri) => {
      const allEntries = ctx.audit.getEntries();
      const verification = HashChainAuditLog.verify(allEntries);
      const recent = allEntries.slice(-50);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                count: allEntries.length,
                chainValid: verification.valid,
                ...(verification.brokenAtSeq !== undefined
                  ? { invalidAtSeq: verification.brokenAtSeq }
                  : {}),
                entries: recent,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
}
