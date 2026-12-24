import {
  type AxInputNode,
  type DistilledNode,
  diffSnapshots,
  stripHiddenText,
} from "@dia-mcp/core";
import type { RawAxNode } from "@dia-mcp/drivers";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ToolRuntimeContext, registerDiaTool, safeResolveTabOrigin } from "./context.js";

function rawToAxInput(nodes: RawAxNode[]): AxInputNode[] {
  return nodes.map((n) => ({
    role: n.role,
    name: n.name,
    value: n.value,
    ignored: n.ignored,
    hidden: n.hidden,
    disabled: n.disabled,
    focused: n.focused,
    backendDOMNodeId: n.backendDOMNodeId,
    children: n.children ? rawToAxInput(n.children) : undefined,
  }));
}

function collectAxText(nodes: DistilledNode[]): string[] {
  const parts: string[] = [];
  for (const node of nodes) {
    if (node.synthetic) continue;
    if (node.name && node.name.trim().length > 0) {
      parts.push(node.name.trim());
    }
    if (node.value !== undefined && String(node.value).trim().length > 0) {
      parts.push(String(node.value).trim());
    }
    if (node.children.length > 0) {
      parts.push(...collectAxText(node.children));
    }
  }
  return parts;
}

interface A11yFinding {
  severity: "error" | "warning";
  rule: string;
  uid: string;
  role: string;
  message: string;
}

const INTERACTIVE_A11Y_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "menuitem",
  "tab",
]);

function auditAccessibilityTree(roots: DistilledNode[]): A11yFinding[] {
  const findings: A11yFinding[] = [];
  let hasHeading = false;

  const visit = (nodes: DistilledNode[]): void => {
    for (const node of nodes) {
      if (node.synthetic) continue;
      const role = node.role.trim().toLowerCase();
      if (role === "heading") {
        hasHeading = true;
        if (!node.name || node.name.trim().length === 0) {
          findings.push({
            severity: "warning",
            rule: "empty-heading",
            uid: node.uid,
            role: node.role,
            message: "Heading element has no accessible text.",
          });
        }
      }
      if (INTERACTIVE_A11Y_ROLES.has(role) && (!node.name || node.name.trim().length === 0)) {
        findings.push({
          severity: "error",
          rule: "missing-accessible-name",
          uid: node.uid,
          role: node.role,
          message: `Interactive '${node.role}' element is missing an accessible name.`,
        });
      }
      if (role === "image" || role === "img") {
        if (!node.name || node.name.trim().length === 0) {
          findings.push({
            severity: "warning",
            rule: "image-missing-alt",
            uid: node.uid,
            role: node.role,
            message: "Image element is missing alt/accessible name.",
          });
        }
      }
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };

  visit(roots);

  if (!hasHeading && roots.length > 0) {
    findings.push({
      severity: "warning",
      rule: "missing-heading-landmark",
      uid: roots[0]?.uid ?? "root",
      role: "document",
      message: "No heading element detected in the distilled accessibility tree.",
    });
  }

  return findings;
}

export function registerPerceptionTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(
    server,
    "dia_snapshot",
    {
      tabId: z.string().optional(),
      maxNodes: z.number().int().min(10).max(2000).optional(),
      maxRepeatSiblings: z.number().int().min(1).max(100).optional(),
      diffFromGeneration: z.number().int().min(1).optional(),
      format: z.enum(["text", "json"]).optional(),
    },
    async ({ tabId, maxNodes, maxRepeatSiblings, diffFromGeneration, format = "text" }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_snapshot", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_snapshot",
          transport: "internal",
          args: { tabId: targetTabId, diffFromGeneration },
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

      try {
        const driver = ctx.router.resolve("snapshot");
        if (!driver.captureAxTree) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement captureAxTree.`,
            },
            true,
          );
        }
        const rawTree = await driver.captureAxTree(targetTabId);
        const snapshot = ctx.distiller.distill(rawToAxInput(rawTree), {
          maxNodes,
          maxRepeatSiblings,
        });
        ctx.recordSnapshot(snapshot);
        const meta = await safeResolveTabOrigin(ctx, targetTabId);

        if (diffFromGeneration !== undefined) {
          const prev = ctx.getSnapshot(diffFromGeneration);
          if (!prev) {
            ctx.auditJson({
              tool: "dia_snapshot",
              origin: meta.origin,
              profile: meta.profile,
              transport: driver.tier,
              args: { tabId: targetTabId, diffFromGeneration, found: false },
              decision: "ALLOW",
              ruleMatched: decision.ruleMatched,
              durationMs: Date.now() - started,
            });
            return ctx.jsonResult(
              {
                error: "SNAPSHOT_GENERATION_NOT_FOUND",
                message: `Snapshot generation ${diffFromGeneration} is not cached.`,
                currentGeneration: snapshot.generation,
              },
              true,
            );
          }
          const diff = diffSnapshots(prev, snapshot);
          ctx.auditJson({
            tool: "dia_snapshot",
            origin: meta.origin,
            profile: meta.profile,
            transport: driver.tier,
            args: {
              tabId: targetTabId,
              diffFromGeneration,
              toGeneration: snapshot.generation,
              added: diff.added.length,
              removed: diff.removed.length,
              changed: diff.changed.length,
            },
            decision: "ALLOW",
            ruleMatched: decision.ruleMatched,
            durationMs: Date.now() - started,
          });
          return ctx.framedResult(diff, meta.origin, meta.profile);
        }

        ctx.auditJson({
          tool: "dia_snapshot",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            generation: snapshot.generation,
            nodeCount: snapshot.nodeCount,
            truncated: snapshot.truncated,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });

        const payload =
          format === "json"
            ? snapshot
            : `generation=${snapshot.generation} nodes=${snapshot.nodeCount}${snapshot.truncated ? " truncated=true" : ""}\n${ctx.distiller.formatText(snapshot)}`;
        return ctx.framedResult(payload, meta.origin, meta.profile);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_read_content",
    {
      tabId: z.string().optional(),
      selector: z.string().optional(),
      stripHidden: z.boolean().optional(),
      maxChars: z.number().int().min(100).max(100_000).optional(),
    },
    async ({ tabId, selector, stripHidden = true, maxChars = 20_000 }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_read_content", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_read_content",
          transport: "internal",
          args: { tabId: targetTabId, selector },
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

      try {
        const driver = ctx.router.resolve("snapshot");
        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        let rawText = "";

        if (driver.evaluateJs) {
          const encodedSelector = JSON.stringify(selector ?? null);
          const evaluated = await driver.evaluateJs(
            targetTabId,
            `(() => {
              const sel = ${encodedSelector};
              const el = sel ? document.querySelector(sel) : document.body;
              if (!el) return "";
              return String(el.innerText ?? el.textContent ?? "");
            })()`,
          );
          rawText = typeof evaluated === "string" ? evaluated : String(evaluated ?? "");
        } else if (driver.captureAxTree) {
          const rawTree = await driver.captureAxTree(targetTabId);
          const distilled = ctx.distiller.distill(rawToAxInput(rawTree));
          rawText = collectAxText(distilled.roots).join("\n");
        } else {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' cannot extract page content.`,
            },
            true,
          );
        }

        const cleaned = stripHidden ? stripHiddenText(rawText) : rawText;
        const truncated = cleaned.length > maxChars;
        const content = truncated ? `${cleaned.slice(0, maxChars)}\n... [truncated]` : cleaned;

        ctx.auditJson({
          tool: "dia_read_content",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: { tabId: targetTabId, selector, charCount: content.length, truncated },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });

        return ctx.framedResult(content, meta.origin, meta.profile);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_screenshot",
    {
      tabId: z.string().optional(),
      format: z.enum(["png", "jpeg", "webp"]).optional(),
      quality: z.number().int().min(1).max(100).optional(),
      fullPage: z.boolean().optional(),
    },
    async ({ tabId, format = "png", quality, fullPage }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_screenshot", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_screenshot",
          transport: "internal",
          args: { tabId: targetTabId, format, fullPage },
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

      try {
        const driver = ctx.router.resolve("screenshot");
        if (!driver.screenshot) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement screenshot.`,
            },
            true,
          );
        }
        const result = await driver.screenshot(targetTabId, { format, quality, fullPage });
        ctx.auditJson({
          tool: "dia_screenshot",
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            format,
            fullPage,
            redactedRects: result.redactedRects ?? 0,
            bytesApprox: Math.floor((result.base64.length * 3) / 4),
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return {
          content: [
            {
              type: "image",
              data: result.base64,
              mimeType: result.mimeType,
            },
            {
              type: "text",
              text: JSON.stringify({
                tabId: targetTabId,
                mimeType: result.mimeType,
                redactedRects: result.redactedRects ?? 0,
              }),
            },
          ],
        };
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_element_inspect",
    {
      tabId: z.string().optional(),
      uid: z.string().optional(),
      selector: z.string().optional(),
    },
    async ({ tabId, uid, selector }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_element_inspect", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_element_inspect",
          transport: "internal",
          args: { tabId: targetTabId, uid, selector },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      if (!uid && !selector) {
        return ctx.jsonResult(
          { error: "MISSING_TARGET", message: "Provide either uid or selector." },
          true,
        );
      }

      const fingerprint = uid ? ctx.distiller.resolveUid(uid) : undefined;
      if (uid && !selector) {
        ctx.auditJson({
          tool: "dia_element_inspect",
          transport: "internal",
          args: { tabId: targetTabId, uid, found: Boolean(fingerprint) },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        if (!fingerprint) {
          return ctx.jsonResult({ found: false, uid }, true);
        }
        return ctx.framedResult(
          { found: true, uid, fingerprint },
          targetTabId ? `dia://tab/${targetTabId}` : "dia://local-snapshot",
        );
      }

      if (!targetTabId) {
        return ctx.jsonResult(
          { error: "MISSING_TAB_ID", message: "No tabId provided and no active tab is selected." },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("snapshot");
        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        if (!driver.evaluateJs) {
          return ctx.framedResult(
            { found: Boolean(fingerprint), uid, selector, fingerprint: fingerprint ?? null },
            meta.origin,
            meta.profile,
          );
        }
        const encodedSelector = JSON.stringify(selector);
        const elementInfo = await driver.evaluateJs(
          targetTabId,
          `(() => {
            const el = document.querySelector(${encodedSelector});
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return {
              tag: el.tagName.toLowerCase(),
              id: el.id || undefined,
              role: el.getAttribute("role") || undefined,
              ariaLabel: el.getAttribute("aria-label") || undefined,
              disabled: Boolean(el.disabled),
              rect: { x: r.x, y: r.y, width: r.width, height: r.height },
              styles: {
                display: cs.display,
                visibility: cs.visibility,
                color: cs.color,
                backgroundColor: cs.backgroundColor,
                fontSize: cs.fontSize,
              },
            };
          })()`,
        );
        ctx.auditJson({
          tool: "dia_element_inspect",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: { tabId: targetTabId, uid, selector, found: elementInfo !== null },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult(
          {
            found: elementInfo !== null,
            uid: uid ?? null,
            selector,
            fingerprint: fingerprint ?? null,
            element: elementInfo,
          },
          meta.origin,
          meta.profile,
        );
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_a11y_audit",
    {
      tabId: z.string().optional(),
    },
    async ({ tabId }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_a11y_audit", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_a11y_audit",
          transport: "internal",
          args: { tabId: targetTabId },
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

      try {
        const driver = ctx.router.resolve("snapshot");
        if (!driver.captureAxTree) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement captureAxTree.`,
            },
            true,
          );
        }
        const rawTree = await driver.captureAxTree(targetTabId);
        const snapshot = ctx.distiller.distill(rawToAxInput(rawTree), { maxNodes: 1000 });
        const findings = auditAccessibilityTree(snapshot.roots);
        const meta = await safeResolveTabOrigin(ctx, targetTabId);

        ctx.auditJson({
          tool: "dia_a11y_audit",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            nodeCount: snapshot.nodeCount,
            findingCount: findings.length,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });

        return ctx.framedResult(
          {
            tabId: targetTabId,
            nodeCount: snapshot.nodeCount,
            errorCount: findings.filter((f) => f.severity === "error").length,
            warningCount: findings.filter((f) => f.severity === "warning").length,
            findings,
          },
          meta.origin,
          meta.profile,
        );
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );
}
