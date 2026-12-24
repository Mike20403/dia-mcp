import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { RiskTier } from "@dia-mcp/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FULL_TOOL_CATALOG, type ToolsetPreset, resolveToolsets } from "../toolsets.js";
import { type ToolRuntimeContext, registerDiaTool } from "./context.js";

const toolsetNameSchema = z.enum([
  "core",
  "nav",
  "interact",
  "observe",
  "devtools",
  "dia-native",
  "experimental",
]);

const presetSchema = z.enum(["slim", "standard", "devtools", "dia-power", "full"]);

export function registerCoreGovernanceTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(
    server,
    "dia_policy_check",
    {
      tool: z.string().min(1),
      tier: z.enum(["read-only", "standard", "destructive", "experimental"]),
      url: z.string().optional(),
      profile: z.string().optional(),
    },
    async ({ tool, tier, url, profile }) => {
      const decision = ctx.enforce({
        tool,
        tier: tier as RiskTier,
        url,
        profile,
      });
      return ctx.jsonResult(decision);
    },
  );

  registerDiaTool(
    server,
    "dia_toolset_manage",
    {
      action: z.enum(["status", "set_preset", "enable", "disable"]).optional(),
      preset: presetSchema.optional(),
      toolsets: z.array(toolsetNameSchema).optional(),
    },
    async ({ action = "status", preset, toolsets }) => {
      const started = Date.now();
      if (action === "set_preset" && preset) {
        const nextPreset = preset as ToolsetPreset;
        ctx.preset = nextPreset;
        ctx.activeToolsets.clear();
        for (const ts of resolveToolsets(nextPreset)) {
          ctx.activeToolsets.add(ts);
        }
      } else if (action === "enable" && toolsets) {
        for (const ts of toolsets) {
          ctx.activeToolsets.add(ts);
        }
      } else if (action === "disable" && toolsets) {
        for (const ts of toolsets) {
          if (ts !== "core") {
            ctx.activeToolsets.delete(ts);
          }
        }
      }

      ctx.auditJson({
        tool: "dia_toolset_manage",
        transport: "internal",
        args: { action, preset: ctx.preset, activeToolsets: [...ctx.activeToolsets] },
        decision: "ALLOW",
        ruleMatched: "policy.allow",
        durationMs: Date.now() - started,
      });

      return ctx.jsonResult({
        preset: ctx.preset,
        activeToolsets: [...ctx.activeToolsets],
        registeredTools: FULL_TOOL_CATALOG.map((t) => ({
          name: t.name,
          toolset: t.toolset,
          tier: t.tier,
          annotations: t.annotations,
        })),
      });
    },
  );

  registerDiaTool(
    server,
    "dia_hitl_handoff",
    {
      reason: z.enum(["login", "2fa", "captcha", "payment", "consent", "visual_check"]),
      message: z.string().min(1),
      url: z.string().optional(),
      tabId: z.string().optional(),
    },
    async ({ reason, message, url, tabId }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      ctx.auditJson({
        tool: "dia_hitl_handoff",
        transport: "internal",
        args: { reason, tabId: targetTabId, hasUrl: Boolean(url) },
        decision: "ALLOW",
        ruleMatched: "hitl.handoff",
        durationMs: Date.now() - started,
      });
      return ctx.jsonResult({
        status: "awaiting_human",
        reason,
        message,
        ...(url ? { url } : {}),
        ...(targetTabId ? { tabId: targetTabId } : {}),
      });
    },
  );
}

export function registerDiaNativeTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(
    server,
    "dia_tab_group_manage",
    {
      action: z.enum(["list", "create", "update", "ungroup", "collapse"]),
      groupId: z.number().int().optional(),
      title: z.string().optional(),
      color: z
        .enum(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"])
        .optional(),
      collapsed: z.boolean().optional(),
      tabIds: z.array(z.number().int()).optional(),
    },
    async (options) => {
      const started = Date.now();
      const tier = options.action === "list" ? "read-only" : "standard";
      const decision = ctx.enforce({ tool: "dia_tab_group_manage", tier });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_tab_group_manage",
          transport: "internal",
          args: { action: options.action, groupId: options.groupId },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      try {
        const driver = ctx.router.resolve("tab_groups");
        if (!driver.manageTabGroup) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_EXTENSION",
              message: `Active driver '${driver.tier}' does not implement manageTabGroup.`,
            },
            true,
          );
        }
        const result = await driver.manageTabGroup(options);
        ctx.auditJson({
          tool: "dia_tab_group_manage",
          transport: driver.tier,
          args: {
            action: options.action,
            groupId: result.groupId,
            tabCount: result.tabIds.length,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(result);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_context_bundle",
    {
      profile: z.string().optional(),
      maxTabs: z.number().int().min(1).max(100).optional(),
      includeSnapshots: z.boolean().optional(),
    },
    async ({ profile, maxTabs = 20, includeSnapshots = false }) => {
      const started = Date.now();
      const targetProfile = profile ?? ctx.pep.getBoundProfile();
      const decision = ctx.enforce({
        tool: "dia_context_bundle",
        tier: "read-only",
        profile: targetProfile,
      });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_context_bundle",
          profile: targetProfile,
          transport: "internal",
          args: { profile: targetProfile, maxTabs, includeSnapshots },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      try {
        const tabDriver = ctx.router.resolve("tab_list");
        const tabs = (await tabDriver.listTabs(targetProfile)).slice(0, maxTabs);
        const bundle: Array<{
          id: string;
          title: string;
          url: string;
          profile: string;
          isPinned: boolean;
          isFocused: boolean;
          snapshot?: string;
        }> = tabs.map((t) => ({
          id: t.id,
          title: t.title,
          url: t.url,
          profile: t.profile,
          isPinned: t.isPinned,
          isFocused: t.isFocused,
        }));

        if (includeSnapshots) {
          let snapshotDriver: ReturnType<typeof ctx.router.resolve> | null = null;
          try {
            snapshotDriver = ctx.router.resolve("snapshot");
          } catch {
            snapshotDriver = null;
          }
          if (snapshotDriver?.captureAxTree) {
            for (const entry of bundle) {
              try {
                const rawTree = await snapshotDriver.captureAxTree(entry.id);
                const distilled = ctx.distiller.distill(rawTree, { maxNodes: 100 });
                entry.snapshot = ctx.distiller.formatText(distilled);
              } catch {
                // Skip tabs that cannot be snapshotted.
              }
            }
          }
        }

        ctx.auditJson({
          tool: "dia_context_bundle",
          profile: targetProfile,
          transport: tabDriver.tier,
          args: { profile: targetProfile, tabCount: bundle.length, includeSnapshots },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });

        return ctx.framedResult(
          {
            profile: targetProfile ?? null,
            tabCount: bundle.length,
            tabs: bundle,
          },
          "dia://context-bundle",
          targetProfile,
        );
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_artifact_cleanup",
    {
      maxAgeMs: z.number().int().min(0).optional(),
      dryRun: z.boolean().optional(),
    },
    async ({ maxAgeMs = 0, dryRun = false }) => {
      const started = Date.now();
      const decision = ctx.enforce({ tool: "dia_artifact_cleanup", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_artifact_cleanup",
          transport: "internal",
          args: { maxAgeMs, dryRun },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      if (!existsSync(ctx.artifactDir)) {
        return ctx.jsonResult({
          artifactDir: ctx.artifactDir,
          dryRun,
          removedCount: 0,
          removedFiles: [],
        });
      }

      const now = Date.now();
      const removedFiles: string[] = [];
      for (const entry of readdirSync(ctx.artifactDir)) {
        const candidate = join(ctx.artifactDir, entry);
        if (!ctx.isPathInsideDir(candidate, ctx.artifactDir)) {
          continue;
        }
        try {
          const st = statSync(candidate);
          if (maxAgeMs > 0 && now - st.mtimeMs < maxAgeMs) {
            continue;
          }
          if (!dryRun) {
            rmSync(candidate, { recursive: true, force: true });
          }
          removedFiles.push(entry);
        } catch {
          // Ignore entries that disappeared or cannot be stat'd.
        }
      }

      ctx.auditJson({
        tool: "dia_artifact_cleanup",
        transport: "internal",
        args: { dryRun, maxAgeMs, removedCount: removedFiles.length },
        decision: "ALLOW",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });

      return ctx.jsonResult({
        artifactDir: ctx.artifactDir,
        dryRun,
        removedCount: removedFiles.length,
        removedFiles,
      });
    },
  );
}
