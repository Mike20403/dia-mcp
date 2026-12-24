import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type ToolRuntimeContext,
  extractOrigin,
  hasUrlQueryParams,
  registerDiaTool,
} from "./context.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function registerNavigationTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(
    server,
    "dia_tab_open",
    {
      url: z.string().min(1),
      background: z.boolean().optional(),
      profile: z.string().optional(),
    },
    async ({ url, background, profile }) => {
      const started = Date.now();
      const targetProfile = profile ?? ctx.pep.getBoundProfile();
      const decision = ctx.enforce({
        tool: "dia_tab_open",
        tier: "standard",
        url,
        profile: targetProfile,
        allowAboutBlank: true,
        allowLocalhost: true,
      });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_tab_open",
          origin: extractOrigin(url),
          profile: targetProfile,
          transport: "internal",
          args: { url, background, profile: targetProfile },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      const taintCheck = ctx.taint.checkNavigationOrWrite(url, {
        hasQueryParams: hasUrlQueryParams(url),
      });
      if (!taintCheck.allowed) {
        ctx.auditJson({
          tool: "dia_tab_open",
          origin: extractOrigin(url),
          profile: targetProfile,
          transport: "internal",
          args: { url, background, profile: targetProfile },
          decision: "DENY",
          ruleMatched: "taint.cross-origin-exfiltration",
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(
          {
            allowed: false,
            code: "DENY_EXFILTRATION",
            ruleMatched: "taint.cross-origin-exfiltration",
            reason: taintCheck.reason,
          },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("tab_open");
        if (!driver.openTab) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement openTab.`,
            },
            true,
          );
        }
        const tab = await driver.openTab(url, { background, profile: targetProfile });
        if (!background || !ctx.activeTabId) {
          ctx.activeTabId = tab.id;
        }
        ctx.auditJson({
          tool: "dia_tab_open",
          origin: extractOrigin(tab.url || url),
          profile: targetProfile,
          transport: driver.tier,
          args: { tabId: tab.id, background, profile: targetProfile },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult(
          { tab },
          extractOrigin(tab.url || url) ?? `dia://tab/${tab.id}`,
          targetProfile,
        );
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_tab_close",
    {
      tabId: z.string().min(1),
    },
    async ({ tabId }) => {
      const started = Date.now();
      const decision = ctx.enforce({ tool: "dia_tab_close", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_tab_close",
          transport: "internal",
          args: { tabId },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      try {
        const driver = ctx.router.resolve("tab_close");
        if (!driver.closeTab) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement closeTab.`,
            },
            true,
          );
        }
        await driver.closeTab(tabId);
        if (ctx.activeTabId === tabId) {
          ctx.activeTabId = undefined;
        }
        ctx.auditJson({
          tool: "dia_tab_close",
          transport: driver.tier,
          args: { tabId },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ closed: true, tabId });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_navigate",
    {
      tabId: z.string().optional(),
      action: z.enum(["goto", "back", "forward", "reload"]).optional(),
      url: z.string().optional(),
    },
    async ({ tabId, action = "goto", url }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({
        tool: "dia_navigate",
        tier: "standard",
        url: action === "goto" ? url : undefined,
        allowAboutBlank: true,
        allowLocalhost: true,
      });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_navigate",
          origin: extractOrigin(url),
          transport: "internal",
          args: { tabId: targetTabId, action, url },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      if (!targetTabId) {
        return ctx.jsonResult(
          { error: "MISSING_TAB_ID", message: "No tabId provided and no active tab is selected." },
          true,
        );
      }

      if (action === "goto") {
        if (!url) {
          return ctx.jsonResult(
            { error: "MISSING_URL", message: "dia_navigate with action 'goto' requires a url." },
            true,
          );
        }
        const taintCheck = ctx.taint.checkNavigationOrWrite(url, {
          hasQueryParams: hasUrlQueryParams(url),
        });
        if (!taintCheck.allowed) {
          ctx.auditJson({
            tool: "dia_navigate",
            origin: extractOrigin(url),
            transport: "internal",
            args: { tabId: targetTabId, action, url },
            decision: "DENY",
            ruleMatched: "taint.cross-origin-exfiltration",
            durationMs: Date.now() - started,
          });
          return ctx.jsonResult(
            {
              allowed: false,
              code: "DENY_EXFILTRATION",
              ruleMatched: "taint.cross-origin-exfiltration",
              reason: taintCheck.reason,
            },
            true,
          );
        }
      }

      try {
        const driver = ctx.router.resolve("interact");
        if (!driver.navigate) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement navigate.`,
            },
            true,
          );
        }
        const result = await driver.navigate(targetTabId, { url, action });
        ctx.activeTabId = targetTabId;
        ctx.auditJson({
          tool: "dia_navigate",
          origin: extractOrigin(result.url || url),
          transport: driver.tier,
          args: { tabId: targetTabId, action, url: result.url },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult(
          { tabId: targetTabId, action, ...result },
          extractOrigin(result.url || url) ?? `dia://tab/${targetTabId}`,
        );
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_wait_for",
    {
      tabId: z.string().optional(),
      selector: z.string().optional(),
      text: z.string().optional(),
      urlContains: z.string().optional(),
      timeoutMs: z.number().int().min(50).max(30_000).optional(),
    },
    async ({ tabId, selector, text, urlContains, timeoutMs = 5_000 }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_wait_for", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_wait_for",
          transport: "internal",
          args: { tabId: targetTabId, selector, text, urlContains },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      if (!targetTabId) {
        return ctx.jsonResult(
          { error: "MISSING_TAB_ID", message: "No tabId provided and no active tab is selected." },
          true,
        );
      }
      if (!selector && !text && !urlContains) {
        return ctx.jsonResult(
          {
            error: "MISSING_CONDITION",
            message: "Provide at least one of selector, text, or urlContains.",
          },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("snapshot");
        const deadline = started + timeoutMs;
        let matched = false;

        while (Date.now() <= deadline) {
          if (driver.evaluateJs) {
            const payload = JSON.stringify({ selector, text, urlContains });
            const ok = await driver.evaluateJs(
              targetTabId,
              `(() => {
                const c = ${payload};
                if (c.urlContains && !location.href.includes(c.urlContains)) return false;
                if (c.selector && !document.querySelector(c.selector)) return false;
                if (c.text && !(document.body?.innerText || "").includes(c.text)) return false;
                return true;
              })()`,
            );
            if (ok === true) {
              matched = true;
              break;
            }
          } else if (driver.captureAxTree) {
            const tree = await driver.captureAxTree(targetTabId);
            const serialized = JSON.stringify(tree);
            const ok =
              (!text || serialized.includes(text)) &&
              (!urlContains || serialized.includes(urlContains)) &&
              !selector;
            if (ok) {
              matched = true;
              break;
            }
          }
          if (Date.now() + 100 > deadline) break;
          await sleep(100);
        }

        const elapsedMs = Date.now() - started;
        ctx.auditJson({
          tool: "dia_wait_for",
          transport: driver.tier,
          args: { tabId: targetTabId, matched, elapsedMs },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: elapsedMs,
        });
        return ctx.jsonResult({
          matched,
          elapsedMs,
          tabId: targetTabId,
          condition: { selector, text, urlContains },
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_dialog_handle",
    {
      tabId: z.string().optional(),
      action: z.enum(["accept", "dismiss"]),
      promptText: z.string().optional(),
    },
    async ({ tabId, action, promptText }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_dialog_handle", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_dialog_handle",
          transport: "internal",
          args: { tabId: targetTabId, action },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      ctx.auditJson({
        tool: "dia_dialog_handle",
        transport: "internal",
        args: { tabId: targetTabId, action, hasPromptText: Boolean(promptText) },
        decision: "ALLOW",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });

      return ctx.jsonResult(
        {
          error: "CAPABILITY_REQUIRES_CDP",
          message:
            "Native dialog interception (Page.handleJavaScriptDialog) is not yet exposed by the active BrowserDriver interface.",
          action,
          tabId: targetTabId ?? null,
        },
        true,
      );
    },
  );
}
