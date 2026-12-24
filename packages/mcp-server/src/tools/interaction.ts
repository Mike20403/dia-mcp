import { type FieldMetadata, isSensitiveField, scrubSecrets } from "@dia-mcp/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ToolRuntimeContext, registerDiaTool, safeResolveTabOrigin } from "./context.js";

const fieldMetaSchema = z
  .object({
    type: z.string().optional(),
    autocomplete: z.string().optional(),
    name: z.string().optional(),
    id: z.string().optional(),
    label: z.string().optional(),
    placeholder: z.string().optional(),
    ariaLabel: z.string().optional(),
  })
  .optional();

function checkSensitiveInput(
  ctx: ToolRuntimeContext,
  uid: string | undefined,
  selector: string | undefined,
  fieldMeta: FieldMetadata | undefined,
  maskInLogs: boolean | undefined,
): boolean {
  if (maskInLogs) return true;
  if (fieldMeta && isSensitiveField(fieldMeta)) return true;
  if (selector && isSensitiveField({ name: selector, id: selector })) return true;
  if (uid) {
    const fp = ctx.distiller.resolveUid(uid);
    if (fp && isSensitiveField({ name: fp.name, label: fp.name, ariaLabel: fp.name })) {
      return true;
    }
  }
  return false;
}

export function registerInteractionTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(
    server,
    "dia_click",
    {
      tabId: z.string().optional(),
      uid: z.string().optional(),
      selector: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
    },
    async ({ tabId, uid, selector, x, y }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_click", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_click",
          transport: "internal",
          args: { tabId: targetTabId, uid, selector, x, y },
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
      if (!uid && !selector && (x === undefined || y === undefined)) {
        return ctx.jsonResult(
          { error: "MISSING_TARGET", message: "Provide uid, selector, or both x and y." },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("interact");
        if (!driver.click) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement click.`,
            },
            true,
          );
        }
        await driver.click(targetTabId, { uid, selector, x, y });
        ctx.auditJson({
          tool: "dia_click",
          transport: driver.tier,
          args: { tabId: targetTabId, uid, selector, x, y },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ clicked: true, tabId: targetTabId, uid, selector, x, y });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_type",
    {
      tabId: z.string().optional(),
      uid: z.string().optional(),
      selector: z.string().optional(),
      text: z.string(),
      clearFirst: z.boolean().optional(),
      pressEnter: z.boolean().optional(),
      fieldMeta: fieldMetaSchema,
      maskInLogs: z.boolean().optional(),
    },
    async ({ tabId, uid, selector, text, clearFirst, pressEnter, fieldMeta, maskInLogs }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const sensitive = checkSensitiveInput(ctx, uid, selector, fieldMeta, maskInLogs);
      const loggedText = sensitive ? "[REDACTED]" : scrubSecrets(text);

      const decision = ctx.enforce({ tool: "dia_type", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_type",
          transport: "internal",
          args: { tabId: targetTabId, uid, selector, text: loggedText, masked: sensitive },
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
      if (!uid && !selector) {
        return ctx.jsonResult(
          { error: "MISSING_TARGET", message: "Provide uid or selector for dia_type." },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("interact");
        if (!driver.typeText) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement typeText.`,
            },
            true,
          );
        }
        await driver.typeText(targetTabId, { uid, selector }, text, { clearFirst, pressEnter });
        ctx.auditJson({
          tool: "dia_type",
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            uid,
            selector,
            text: loggedText,
            textLength: text.length,
            masked: sensitive,
            clearFirst,
            pressEnter,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({
          typed: true,
          tabId: targetTabId,
          uid,
          selector,
          masked: sensitive,
          textLength: text.length,
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_form_fill",
    {
      tabId: z.string().optional(),
      fields: z
        .array(
          z.object({
            uid: z.string().optional(),
            selector: z.string().optional(),
            value: z.string(),
            clearFirst: z.boolean().optional(),
            fieldMeta: fieldMetaSchema,
            maskInLogs: z.boolean().optional(),
          }),
        )
        .min(1),
      submit: z.boolean().optional(),
    },
    async ({ tabId, fields, submit }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_form_fill", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_form_fill",
          transport: "internal",
          args: { tabId: targetTabId, fieldCount: fields.length },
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
        const driver = ctx.router.resolve("interact");
        if (!driver.typeText) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement typeText.`,
            },
            true,
          );
        }

        const loggedFields: Array<{
          uid?: string;
          selector?: string;
          value: string;
          masked: boolean;
        }> = [];
        for (let i = 0; i < fields.length; i += 1) {
          const field = fields[i];
          if (!field) continue;
          if (!field.uid && !field.selector) {
            return ctx.jsonResult(
              { error: "MISSING_TARGET", message: `Field at index ${i} needs uid or selector.` },
              true,
            );
          }
          const sensitive = checkSensitiveInput(
            ctx,
            field.uid,
            field.selector,
            field.fieldMeta,
            field.maskInLogs,
          );
          await driver.typeText(
            targetTabId,
            { uid: field.uid, selector: field.selector },
            field.value,
            {
              clearFirst: field.clearFirst ?? true,
              pressEnter: Boolean(submit && i === fields.length - 1),
            },
          );
          loggedFields.push({
            uid: field.uid,
            selector: field.selector,
            value: sensitive ? "[REDACTED]" : scrubSecrets(field.value),
            masked: sensitive,
          });
        }

        ctx.auditJson({
          tool: "dia_form_fill",
          transport: driver.tier,
          args: { tabId: targetTabId, fields: loggedFields, submit: Boolean(submit) },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });

        return ctx.jsonResult({
          filled: loggedFields.length,
          submitted: Boolean(submit),
          maskedCount: loggedFields.filter((f) => f.masked).length,
          tabId: targetTabId,
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_press_key",
    {
      tabId: z.string().optional(),
      key: z.string().min(1),
      modifiers: z.array(z.enum(["Alt", "Control", "Meta", "Shift"])).optional(),
    },
    async ({ tabId, key, modifiers = [] }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_press_key", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_press_key",
          transport: "internal",
          args: { tabId: targetTabId, key, modifiers },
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
        const driver = ctx.router.resolve("interact");
        if (!driver.evaluateJs) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not support keyboard dispatch.`,
            },
            true,
          );
        }
        const payload = JSON.stringify({
          key,
          altKey: modifiers.includes("Alt"),
          ctrlKey: modifiers.includes("Control"),
          metaKey: modifiers.includes("Meta"),
          shiftKey: modifiers.includes("Shift"),
        });
        await driver.evaluateJs(
          targetTabId,
          `(() => {
            const p = ${payload};
            const target = document.activeElement || document.body;
            const opts = { key: p.key, altKey: p.altKey, ctrlKey: p.ctrlKey, metaKey: p.metaKey, shiftKey: p.shiftKey, bubbles: true, cancelable: true };
            target.dispatchEvent(new KeyboardEvent("keydown", opts));
            target.dispatchEvent(new KeyboardEvent("keyup", opts));
            return true;
          })()`,
        );
        ctx.auditJson({
          tool: "dia_press_key",
          transport: driver.tier,
          args: { tabId: targetTabId, key, modifiers },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ pressed: true, tabId: targetTabId, key, modifiers });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_scroll",
    {
      tabId: z.string().optional(),
      direction: z.enum(["up", "down", "left", "right"]).optional(),
      amount: z.number().int().min(1).max(10_000).optional(),
      selector: z.string().optional(),
    },
    async ({ tabId, direction = "down", amount = 500, selector }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_scroll", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_scroll",
          transport: "internal",
          args: { tabId: targetTabId, direction, amount, selector },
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
        const driver = ctx.router.resolve("interact");
        if (!driver.evaluateJs) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not support scroll evaluation.`,
            },
            true,
          );
        }
        const payload = JSON.stringify({ direction, amount, selector: selector ?? null });
        await driver.evaluateJs(
          targetTabId,
          `(() => {
            const p = ${payload};
            if (p.selector) {
              const el = document.querySelector(p.selector);
              if (!el) return false;
              el.scrollIntoView({ behavior: "instant", block: "center" });
              return true;
            }
            const dx = p.direction === "right" ? p.amount : p.direction === "left" ? -p.amount : 0;
            const dy = p.direction === "down" ? p.amount : p.direction === "up" ? -p.amount : 0;
            window.scrollBy(dx, dy);
            return true;
          })()`,
        );
        ctx.auditJson({
          tool: "dia_scroll",
          transport: driver.tier,
          args: { tabId: targetTabId, direction, amount, selector },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ scrolled: true, tabId: targetTabId, direction, amount, selector });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_file_upload",
    {
      tabId: z.string().optional(),
      selector: z.string().optional(),
      uid: z.string().optional(),
      paths: z.array(z.string().min(1)).min(1),
    },
    async ({ tabId, selector, uid, paths }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_file_upload", tier: "destructive" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_file_upload",
          transport: "internal",
          args: { tabId: targetTabId, fileCount: paths.length },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      const resolvedPaths: string[] = [];
      for (const rawPath of paths) {
        const validation = ctx.resolveUploadPath(rawPath);
        if (!validation.allowed) {
          ctx.auditJson({
            tool: "dia_file_upload",
            transport: "internal",
            args: { tabId: targetTabId, rejected: true, reason: validation.reason },
            decision: "DENY",
            ruleMatched: "upload.path-outside-root",
            durationMs: Date.now() - started,
          });
          return ctx.jsonResult(
            {
              allowed: false,
              code: "DENY_UPLOAD_PATH",
              ruleMatched: "upload.path-outside-root",
              reason: validation.reason,
            },
            true,
          );
        }
        resolvedPaths.push(validation.realPath);
      }

      ctx.auditJson({
        tool: "dia_file_upload",
        transport: "internal",
        args: {
          tabId: targetTabId,
          selector,
          uid,
          fileCount: resolvedPaths.length,
        },
        decision: "ALLOW",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });

      return ctx.jsonResult(
        {
          error: "CAPABILITY_REQUIRES_CDP",
          message:
            "All upload paths passed allowedUploadRoots containment checks, but DOM.setFileInputFiles is not yet exposed by the active BrowserDriver interface.",
          validatedCount: resolvedPaths.length,
          requiresConfirmation: decision.requiresConfirmation,
        },
        true,
      );
    },
  );

  registerDiaTool(
    server,
    "dia_evaluate_js",
    {
      tabId: z.string().optional(),
      expression: z.string().min(1),
      world: z.enum(["main", "isolated"]).optional(),
      timeoutMs: z.number().int().min(100).max(60_000).optional(),
    },
    async ({ tabId, expression, world = "isolated", timeoutMs }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_evaluate_js", tier: "destructive" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_evaluate_js",
          transport: "internal",
          args: { tabId: targetTabId, world, expressionLength: expression.length },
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
        const driver = ctx.router.resolve("interact");
        if (!driver.evaluateJs) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement evaluateJs.`,
            },
            true,
          );
        }
        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        const value = await driver.evaluateJs(targetTabId, expression, { world, timeoutMs });
        ctx.auditJson({
          tool: "dia_evaluate_js",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            world,
            expressionLength: expression.length,
            requiresConfirmation: decision.requiresConfirmation,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult(
          {
            tabId: targetTabId,
            world,
            requiresConfirmation: decision.requiresConfirmation,
            value: value ?? null,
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
