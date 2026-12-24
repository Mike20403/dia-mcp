import { existsSync } from "node:fs";
import {
  HashChainAuditLog,
  PolicyEnforcementPoint,
  type PolicyMode,
  type RiskTier,
  UntrustedContentFramer,
} from "@dia-mcp/core";
import { type BrowserDriver, DiaAppleScriptDriver, TransportRouter } from "@dia-mcp/drivers";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getKillSwitchPath } from "./doctor.js";
import { MVP_TOOL_CATALOG, type ToolsetPreset, resolveToolsets } from "./toolsets.js";

export interface DiaMcpServerOptions {
  mode?: PolicyMode;
  boundProfile?: string;
  preset?: ToolsetPreset;
  allowExperimental?: boolean;
  drivers?: BrowserDriver[];
  isKillSwitchActive?: () => boolean;
}

export interface DiaMcpServerHandle {
  server: McpServer;
  pep: PolicyEnforcementPoint;
  audit: HashChainAuditLog;
  router: TransportRouter;
  framer: UntrustedContentFramer;
}

export function createDiaMcpServer(options: DiaMcpServerOptions = {}): DiaMcpServerHandle {
  const mode =
    options.mode ?? ((process.env.DIA_MCP_MODE as PolicyMode | undefined) || "read-only");
  const isKillSwitchActive = options.isKillSwitchActive ?? (() => existsSync(getKillSwitchPath()));
  const pep = new PolicyEnforcementPoint({
    mode,
    boundProfile: options.boundProfile,
    allowExperimental: options.allowExperimental ?? false,
    isKillSwitchActive,
  });
  const audit = new HashChainAuditLog();
  const framer = new UntrustedContentFramer();
  const router = new TransportRouter(options.drivers ?? [new DiaAppleScriptDriver()]);
  const preset: ToolsetPreset = options.preset ?? "standard";
  const activeToolsets = new Set(resolveToolsets(preset));

  const server = new McpServer({
    name: "dia-mcp",
    version: "0.1.0",
  });

  const toolMeta = (name: string) => MVP_TOOL_CATALOG.find((t) => t.name === name);

  if (activeToolsets.has("core")) {
    server.tool(
      "dia_session_status",
      toolMeta("dia_session_status")?.description ?? "Session status",
      {},
      async () => {
        const started = Date.now();
        const decision = pep.evaluate({ tool: "dia_session_status", tier: "read-only" });
        audit.append({
          tool: "dia_session_status",
          transport: "internal",
          args: {},
          decision: decision.allowed ? "ALLOW" : "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return {
          isError: !decision.allowed,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  allowed: decision.allowed,
                  code: decision.code,
                  mode: pep.getMode(),
                  boundProfile: pep.getBoundProfile() ?? null,
                  activeTiers: router.getActiveTiers(),
                  preset,
                  activeToolsets: [...activeToolsets],
                  killSwitchActive: isKillSwitchActive(),
                },
                null,
                2,
              ),
            },
          ],
        };
      },
    );

    server.tool(
      "dia_profile_list",
      toolMeta("dia_profile_list")?.description ?? "List Dia profiles",
      {},
      async () => {
        const started = Date.now();
        const decision = pep.evaluate({ tool: "dia_profile_list", tier: "read-only" });
        if (!decision.allowed) {
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(decision) }],
          };
        }
        const driver = router.resolve("profile_list");
        const allProfiles = await driver.listProfiles();
        const bound = pep.getBoundProfile();
        const profiles = bound ? allProfiles.filter((p) => p.name === bound) : allProfiles;
        audit.append({
          tool: "dia_profile_list",
          transport: driver.tier,
          args: {},
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return {
          content: [{ type: "text", text: JSON.stringify({ profiles }, null, 2) }],
        };
      },
    );

    server.tool(
      "dia_tab_list",
      toolMeta("dia_tab_list")?.description ?? "List Dia tabs",
      {
        profile: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      async ({ profile, limit }) => {
        const started = Date.now();
        const targetProfile = profile ?? pep.getBoundProfile();
        const decision = pep.evaluate({
          tool: "dia_tab_list",
          tier: "read-only",
          profile: targetProfile,
        });
        if (!decision.allowed) {
          audit.append({
            tool: "dia_tab_list",
            profile: targetProfile,
            transport: "internal",
            args: { profile: targetProfile, limit },
            decision: "DENY",
            ruleMatched: decision.ruleMatched,
            durationMs: Date.now() - started,
          });
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(decision) }],
          };
        }
        const driver = router.resolve("tab_list");
        const tabs = (await driver.listTabs(targetProfile)).slice(0, limit ?? 50);
        audit.append({
          tool: "dia_tab_list",
          profile: targetProfile,
          transport: driver.tier,
          args: { profile: targetProfile, count: tabs.length },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return {
          content: [
            {
              type: "text",
              text: framer.frame(JSON.stringify({ tabs }, null, 2), {
                origin: "dia://local-tabs",
                profile: targetProfile,
              }),
            },
          ],
        };
      },
    );

    server.tool(
      "dia_policy_check",
      toolMeta("dia_policy_check")?.description ?? "Check policy decision",
      {
        tool: z.string().min(1),
        tier: z.enum(["read-only", "standard", "destructive", "experimental"]),
        url: z.string().optional(),
        profile: z.string().optional(),
      },
      async ({ tool, tier, url, profile }) => {
        const decision = pep.evaluate({
          tool,
          tier: tier as RiskTier,
          url,
          profile,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(decision, null, 2) }],
        };
      },
    );

    server.tool(
      "dia_toolset_manage",
      toolMeta("dia_toolset_manage")?.description ?? "Inspect toolsets",
      {},
      async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                preset,
                activeToolsets: [...activeToolsets],
                registeredTools: MVP_TOOL_CATALOG.map((t) => ({
                  name: t.name,
                  toolset: t.toolset,
                  tier: t.tier,
                  annotations: t.annotations,
                })),
              },
              null,
              2,
            ),
          },
        ],
      }),
    );

    server.tool(
      "dia_hitl_handoff",
      toolMeta("dia_hitl_handoff")?.description ?? "Request human action",
      {
        reason: z.enum(["login", "2fa", "captcha", "payment", "consent", "visual_check"]),
        message: z.string().min(1),
      },
      async ({ reason, message }) => ({
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                status: "awaiting_human",
                reason,
                message,
              },
              null,
              2,
            ),
          },
        ],
      }),
    );
  }

  return { server, pep, audit, router, framer };
}
