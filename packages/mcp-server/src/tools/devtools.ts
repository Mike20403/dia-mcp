import { type CookieLike, redactCookie, redactHeaders, scrubSecrets } from "@dia-mcp/core";
import { summarizePerfTrace } from "@dia-mcp/drivers";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ToolRuntimeContext, registerDiaTool, safeResolveTabOrigin } from "./context.js";

function parseDocumentCookies(cookieHeader: string, domain: string): CookieLike[] {
  if (!cookieHeader.trim()) return [];
  return cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf("=");
      if (idx === -1) {
        return { name: pair, value: "", domain };
      }
      return {
        name: pair.slice(0, idx).trim(),
        value: pair.slice(idx + 1).trim(),
        domain,
      };
    });
}

function asCookieLike(raw: unknown, fallbackDomain: string): CookieLike | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.name !== "string") return null;
  return {
    name: rec.name,
    value: typeof rec.value === "string" ? rec.value : undefined,
    domain: typeof rec.domain === "string" ? rec.domain : fallbackDomain,
    path: typeof rec.path === "string" ? rec.path : undefined,
    expires: typeof rec.expires === "number" ? rec.expires : undefined,
    httpOnly: typeof rec.httpOnly === "boolean" ? rec.httpOnly : undefined,
    secure: typeof rec.secure === "boolean" ? rec.secure : undefined,
    sameSite: typeof rec.sameSite === "string" ? rec.sameSite : undefined,
  };
}

export function registerDevtoolsTools(server: McpServer, ctx: ToolRuntimeContext): void {
  registerDiaTool(
    server,
    "dia_console_list",
    {
      tabId: z.string().optional(),
      levels: z.array(z.enum(["error", "warn", "log", "info", "debug"])).optional(),
      limit: z.number().int().min(1).max(500).optional(),
    },
    async ({ tabId, levels, limit = 100 }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_console_list", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_console_list",
          transport: "internal",
          args: { tabId: targetTabId, levels, limit },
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
        const driver = ctx.router.resolve("console");
        if (!driver.listConsole) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement listConsole.`,
            },
            true,
          );
        }
        const entries = (await driver.listConsole(targetTabId, { levels, limit })).map((entry) => ({
          ...entry,
          text: scrubSecrets(entry.text),
        }));
        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        ctx.auditJson({
          tool: "dia_console_list",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: { tabId: targetTabId, count: entries.length, levels },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult({ tabId: targetTabId, entries }, meta.origin, meta.profile);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_network_list",
    {
      tabId: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
      statusFilter: z.string().optional(),
    },
    async ({ tabId, limit = 100, statusFilter }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_network_list", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_network_list",
          transport: "internal",
          args: { tabId: targetTabId, limit, statusFilter },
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
        const driver = ctx.router.resolve("network");
        if (!driver.listNetwork) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement listNetwork.`,
            },
            true,
          );
        }
        const entries = await driver.listNetwork(targetTabId, { limit, statusFilter });
        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        ctx.auditJson({
          tool: "dia_network_list",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: { tabId: targetTabId, count: entries.length, statusFilter },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult({ tabId: targetTabId, entries }, meta.origin, meta.profile);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_network_inspect",
    {
      tabId: z.string().optional(),
      reqId: z.string().min(1),
      redactAuth: z.boolean().optional(),
    },
    async ({ tabId, reqId, redactAuth = true }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_network_inspect", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_network_inspect",
          transport: "internal",
          args: { tabId: targetTabId, reqId, redactAuth },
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
        const driver = ctx.router.resolve("network");
        if (!driver.inspectNetwork) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement inspectNetwork.`,
            },
            true,
          );
        }
        const detail = await driver.inspectNetwork(targetTabId, reqId);
        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        if (!detail) {
          ctx.auditJson({
            tool: "dia_network_inspect",
            origin: meta.origin,
            profile: meta.profile,
            transport: driver.tier,
            args: { tabId: targetTabId, reqId, found: false, redactAuth },
            decision: "ALLOW",
            ruleMatched: decision.ruleMatched,
            durationMs: Date.now() - started,
          });
          return ctx.jsonResult({ found: false, reqId }, true);
        }

        const sanitized = {
          ...detail,
          ...(detail.requestHeaders
            ? {
                requestHeaders: redactAuth
                  ? redactHeaders(detail.requestHeaders)
                  : detail.requestHeaders,
              }
            : {}),
          ...(detail.responseHeaders
            ? {
                responseHeaders: redactAuth
                  ? redactHeaders(detail.responseHeaders)
                  : detail.responseHeaders,
              }
            : {}),
          ...(detail.requestBody !== undefined
            ? { requestBody: redactAuth ? scrubSecrets(detail.requestBody) : detail.requestBody }
            : {}),
          ...(detail.responseBody !== undefined
            ? {
                responseBody: redactAuth ? scrubSecrets(detail.responseBody) : detail.responseBody,
              }
            : {}),
        };

        const hasAuthHeader =
          Object.keys(detail.requestHeaders ?? {}).some((k) => {
            const lower = k.toLowerCase();
            return lower === "authorization" || lower === "cookie";
          }) ||
          Object.keys(detail.responseHeaders ?? {}).some((k) => k.toLowerCase() === "set-cookie");
        if (hasAuthHeader) {
          ctx.taint.recordRead(detail.url || meta.origin, "authenticated");
        }

        ctx.auditJson({
          tool: "dia_network_inspect",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: { tabId: targetTabId, reqId, found: true, redactAuth },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });

        return ctx.framedResult(
          { found: true, redacted: redactAuth, request: sanitized },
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
    "dia_network_mock",
    {
      action: z.enum(["list", "add", "remove", "clear"]),
      id: z.string().optional(),
      urlPattern: z.string().optional(),
      status: z.number().int().min(100).max(599).optional(),
      body: z.string().optional(),
      headers: z.record(z.string()).optional(),
      block: z.boolean().optional(),
    },
    async ({ action, id, urlPattern, status, body, headers, block }) => {
      const started = Date.now();
      const tier = action === "list" ? "read-only" : "destructive";
      const decision = ctx.enforce({ tool: "dia_network_mock", tier });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_network_mock",
          transport: "internal",
          args: { action, id, urlPattern, block },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      if (action === "list") {
        const rules = [...ctx.networkMocks.values()].map((r) => ({
          id: r.id,
          urlPattern: r.urlPattern,
          status: r.status,
          block: r.block,
          createdAt: r.createdAt,
        }));
        return ctx.jsonResult({ count: rules.length, rules });
      }

      if (action === "clear") {
        const cleared = ctx.networkMocks.size;
        ctx.networkMocks.clear();
        ctx.auditJson({
          tool: "dia_network_mock",
          transport: "internal",
          args: { action, cleared },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ action: "clear", cleared });
      }

      if (action === "remove") {
        if (!id) {
          return ctx.jsonResult(
            { error: "MISSING_ID", message: "Removing a mock requires id." },
            true,
          );
        }
        const removed = ctx.networkMocks.delete(id);
        ctx.auditJson({
          tool: "dia_network_mock",
          transport: "internal",
          args: { action, id, removed },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ action: "remove", id, removed });
      }

      if (!urlPattern) {
        return ctx.jsonResult(
          { error: "MISSING_URL_PATTERN", message: "Adding a mock requires urlPattern." },
          true,
        );
      }
      const ruleId = id ?? `mock-${Date.now()}-${ctx.networkMocks.size + 1}`;
      ctx.networkMocks.set(ruleId, {
        id: ruleId,
        urlPattern,
        status,
        body,
        headers,
        block,
        createdAt: new Date().toISOString(),
      });
      ctx.auditJson({
        tool: "dia_network_mock",
        transport: "internal",
        args: { action: "add", id: ruleId, urlPattern, status, block: Boolean(block) },
        decision: "ALLOW",
        ruleMatched: decision.ruleMatched,
        durationMs: Date.now() - started,
      });
      return ctx.jsonResult({
        action: "add",
        id: ruleId,
        urlPattern,
        status,
        block: Boolean(block),
        requiresConfirmation: decision.requiresConfirmation,
      });
    },
  );

  registerDiaTool(
    server,
    "dia_emulate",
    {
      tabId: z.string().optional(),
      viewport: z
        .object({
          width: z.number().int().min(100).max(7680),
          height: z.number().int().min(100).max(4320),
          deviceScaleFactor: z.number().min(0.5).max(5).optional(),
          mobile: z.boolean().optional(),
        })
        .optional(),
      colorScheme: z.enum(["light", "dark", "no-preference"]).optional(),
      userAgent: z.string().optional(),
      reset: z.boolean().optional(),
    },
    async ({ tabId, viewport, colorScheme, userAgent, reset }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_emulate", tier: "standard" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_emulate",
          transport: "internal",
          args: { tabId: targetTabId, viewport, colorScheme, reset },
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
        if (!driver.emulate) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not implement emulate.`,
            },
            true,
          );
        }
        await driver.emulate(targetTabId, { viewport, colorScheme, userAgent, reset });
        ctx.auditJson({
          tool: "dia_emulate",
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            viewport,
            colorScheme,
            hasUserAgent: Boolean(userAgent),
            reset,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({
          emulated: true,
          tabId: targetTabId,
          viewport: viewport ?? null,
          colorScheme: colorScheme ?? null,
          reset: Boolean(reset),
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_storage_inspect",
    {
      tabId: z.string().optional(),
      kind: z.enum(["cookies", "localStorage", "sessionStorage", "all"]).optional(),
      revealValues: z.boolean().optional(),
    },
    async ({ tabId, kind = "all", revealValues = false }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_storage_inspect", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_storage_inspect",
          transport: "internal",
          args: { tabId: targetTabId, kind, revealValues },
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
              message: `Active driver '${driver.tier}' does not support storage inspection.`,
            },
            true,
          );
        }

        const meta = await safeResolveTabOrigin(ctx, targetTabId);
        const hostname = (() => {
          try {
            return new URL(meta.origin).hostname;
          } catch {
            return meta.origin;
          }
        })();

        const raw = (await driver.evaluateJs(
          targetTabId,
          `(() => {
            const readStorage = (s) => {
              const out = {};
              try {
                for (let i = 0; i < s.length; i += 1) {
                  const k = s.key(i);
                  if (k !== null) out[k] = s.getItem(k) ?? "";
                }
              } catch {}
              return out;
            };
            return {
              cookieHeader: typeof document !== "undefined" ? (document.cookie || "") : "",
              cookies: [],
              localStorage: readStorage(window.localStorage),
              sessionStorage: readStorage(window.sessionStorage),
            };
          })()`,
        )) as {
          cookieHeader?: string;
          cookies?: unknown[];
          localStorage?: Record<string, string>;
          sessionStorage?: Record<string, string>;
        } | null;

        const structuredCookies = Array.isArray(raw?.cookies)
          ? raw.cookies
              .map((c) => asCookieLike(c, hostname))
              .filter((c): c is CookieLike => c !== null)
          : [];
        const parsedCookies =
          structuredCookies.length > 0
            ? structuredCookies
            : parseDocumentCookies(raw?.cookieHeader ?? "", hostname);

        const redactedCookies = parsedCookies.map((c) => redactCookie(c, revealValues));
        const redactMap = (entries: Record<string, string> | undefined) => {
          const out: Record<string, { value: string; redacted: boolean }> = {};
          for (const [k, v] of Object.entries(entries ?? {})) {
            out[k] = revealValues
              ? { value: scrubSecrets(v), redacted: false }
              : { value: "[REDACTED]", redacted: true };
          }
          return out;
        };

        const result: Record<string, unknown> = { tabId: targetTabId, revealValues };
        if (kind === "all" || kind === "cookies") {
          result.cookies = redactedCookies;
        }
        if (kind === "all" || kind === "localStorage") {
          result.localStorage = redactMap(raw?.localStorage);
        }
        if (kind === "all" || kind === "sessionStorage") {
          result.sessionStorage = redactMap(raw?.sessionStorage);
        }

        ctx.taint.recordRead(meta.origin, "authenticated");
        ctx.auditJson({
          tool: "dia_storage_inspect",
          origin: meta.origin,
          profile: meta.profile,
          transport: driver.tier,
          args: {
            tabId: targetTabId,
            kind,
            revealValues,
            cookieCount: redactedCookies.length,
          },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.framedResult(result, meta.origin, meta.profile);
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_storage_mutate",
    {
      tabId: z.string().optional(),
      kind: z.enum(["cookie", "localStorage", "sessionStorage"]),
      action: z.enum(["set", "remove", "clear"]),
      key: z.string().optional(),
      value: z.string().optional(),
    },
    async ({ tabId, kind, action, key, value }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_storage_mutate", tier: "destructive" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_storage_mutate",
          transport: "internal",
          args: { tabId: targetTabId, kind, action, key, valueRedacted: true },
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
      if ((action === "set" || action === "remove") && !key) {
        return ctx.jsonResult(
          { error: "MISSING_KEY", message: `dia_storage_mutate action '${action}' requires key.` },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("interact");
        if (!driver.evaluateJs) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not support storage mutation.`,
            },
            true,
          );
        }
        const payload = JSON.stringify({ kind, action, key: key ?? "", value: value ?? "" });
        await driver.evaluateJs(
          targetTabId,
          `(() => {
            const p = ${payload};
            if (p.kind === "cookie") {
              if (p.action === "set") {
                document.cookie = encodeURIComponent(p.key) + "=" + encodeURIComponent(p.value) + "; path=/";
              } else if (p.action === "remove") {
                document.cookie = encodeURIComponent(p.key) + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
              } else {
                for (const part of document.cookie.split(";")) {
                  const name = part.split("=")[0]?.trim();
                  if (name) document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
                }
              }
              return true;
            }
            const store = p.kind === "localStorage" ? window.localStorage : window.sessionStorage;
            if (p.action === "set") store.setItem(p.key, p.value);
            else if (p.action === "remove") store.removeItem(p.key);
            else store.clear();
            return true;
          })()`,
        );
        ctx.auditJson({
          tool: "dia_storage_mutate",
          transport: driver.tier,
          args: { tabId: targetTabId, kind, action, key, valueRedacted: true },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({
          mutated: true,
          tabId: targetTabId,
          kind,
          action,
          key: key ?? null,
          requiresConfirmation: decision.requiresConfirmation,
        });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );

  registerDiaTool(
    server,
    "dia_perf_trace",
    {
      tabId: z.string().optional(),
      events: z.array(z.record(z.unknown())).optional(),
    },
    async ({ tabId, events }) => {
      const started = Date.now();
      const targetTabId = ctx.resolveTabId(tabId);
      const decision = ctx.enforce({ tool: "dia_perf_trace", tier: "read-only" });
      if (!decision.allowed) {
        ctx.auditJson({
          tool: "dia_perf_trace",
          transport: "internal",
          args: { tabId: targetTabId, providedEvents: events?.length ?? 0 },
          decision: "DENY",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult(decision, true);
      }

      if (events) {
        const summary = summarizePerfTrace(events);
        ctx.auditJson({
          tool: "dia_perf_trace",
          transport: "internal",
          args: { tabId: targetTabId, eventCount: events.length },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ tabId: targetTabId ?? null, source: "events", summary });
      }

      if (!targetTabId) {
        return ctx.jsonResult(
          { error: "MISSING_TAB_ID", message: "No tabId provided and no active tab is selected." },
          true,
        );
      }

      try {
        const driver = ctx.router.resolve("perf_trace");
        if (!driver.evaluateJs) {
          return ctx.jsonResult(
            {
              error: "CAPABILITY_REQUIRES_CDP",
              message: `Active driver '${driver.tier}' does not support live performance entry collection.`,
            },
            true,
          );
        }
        const collected = (await driver.evaluateJs(
          targetTabId,
          `(() => {
            const out = [];
            for (const e of performance.getEntriesByType("paint") || []) {
              if (e.name === "first-contentful-paint") {
                out.push({ name: "firstContentfulPaint", args: { data: { startTime: e.startTime } } });
              }
            }
            for (const e of performance.getEntriesByType("largest-contentful-paint") || []) {
              out.push({ name: "largestContentfulPaint::Candidate", args: { data: { renderTime: e.renderTime || e.startTime } } });
            }
            for (const e of performance.getEntriesByType("layout-shift") || []) {
              out.push({ name: "LayoutShift", args: { data: { score: e.value || 0, hadRecentInput: Boolean(e.hadRecentInput) } } });
            }
            for (const e of performance.getEntriesByType("longtask") || []) {
              out.push({ name: "LongTask", dur: Math.round((e.duration || 0) * 1000) });
            }
            return out;
          })()`,
        )) as Array<Record<string, unknown>> | null;
        const summary = summarizePerfTrace(Array.isArray(collected) ? collected : []);
        ctx.auditJson({
          tool: "dia_perf_trace",
          transport: driver.tier,
          args: { tabId: targetTabId, eventCount: Array.isArray(collected) ? collected.length : 0 },
          decision: "ALLOW",
          ruleMatched: decision.ruleMatched,
          durationMs: Date.now() - started,
        });
        return ctx.jsonResult({ tabId: targetTabId, source: "performance-api", summary });
      } catch (err) {
        return ctx.errorResult(err);
      }
    },
  );
}
