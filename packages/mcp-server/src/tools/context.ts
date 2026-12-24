import { realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type {
  AuditEntry,
  AuditEntryInput,
  AuditFileStore,
  AxSnapshot,
  AxTreeDistiller,
  HashChainAuditLog,
  PolicyDecision,
  PolicyEnforcementPoint,
  PolicyEvaluationInput,
  TaintTracker,
  UntrustedContentFramer,
} from "@dia-mcp/core";
import {
  type BrowserDriver,
  DriverError,
  type TransportRouter,
  type TransportTier,
} from "@dia-mcp/drivers";
import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ZodRawShape } from "zod";
import { getDataDir } from "../doctor.js";
import { type ToolsetName, type ToolsetPreset, getToolCatalogEntry } from "../toolsets.js";

const MAX_STORED_SNAPSHOTS = 20;

export interface NetworkMockRule {
  id: string;
  urlPattern: string;
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  block?: boolean;
  createdAt: string;
}

export type UploadPathValidationResult =
  | { allowed: true; realPath: string }
  | { allowed: false; reason: string };

export interface IsolatedDriverFactoryOptions {
  headless?: boolean;
  executablePath?: string;
  userDataDir?: string;
}

export interface ToolRuntimeContextInit {
  pep: PolicyEnforcementPoint;
  taint: TaintTracker;
  distiller: AxTreeDistiller;
  framer: UntrustedContentFramer;
  audit: HashChainAuditLog;
  auditFileStore?: AuditFileStore;
  isolatedDriverFactory?: (opts: IsolatedDriverFactoryOptions) => BrowserDriver;
  router: TransportRouter;
  preset: ToolsetPreset;
  activeToolsets: Set<ToolsetName>;
  allowedUploadRoots?: string[];
  artifactDir?: string;
  isKillSwitchActive: () => boolean;
}

export interface ToolRuntimeContext {
  readonly pep: PolicyEnforcementPoint;
  readonly taint: TaintTracker;
  readonly distiller: AxTreeDistiller;
  readonly framer: UntrustedContentFramer;
  readonly audit: HashChainAuditLog;
  readonly auditFileStore?: AuditFileStore;
  readonly isolatedDriverFactory?: (opts: IsolatedDriverFactoryOptions) => BrowserDriver;
  readonly dynamicTiers: Set<TransportTier>;
  readonly router: TransportRouter;
  preset: ToolsetPreset;
  readonly activeToolsets: Set<ToolsetName>;
  readonly allowedUploadRoots: string[];
  readonly artifactDir: string;
  activeTabId: string | undefined;
  lastSnapshot: AxSnapshot | undefined;
  readonly snapshots: Map<number, AxSnapshot>;
  readonly networkMocks: Map<string, NetworkMockRule>;
  readonly isKillSwitchActive: () => boolean;

  auditJson(entry: AuditEntryInput): AuditEntry;
  enforce(input: PolicyEvaluationInput): PolicyDecision;
  jsonResult(data: unknown, isError?: boolean): CallToolResult;
  framedResult(data: unknown, origin: string, profile?: string): CallToolResult;
  errorResult(error: unknown): CallToolResult;
  resolveUploadPath(rawPath: string): UploadPathValidationResult;
  isPathInsideDir(rawPath: string, rootDir: string): boolean;
  recordSnapshot(snapshot: AxSnapshot): void;
  getSnapshot(generation: number): AxSnapshot | undefined;
  resolveTabId(explicitTabId?: string): string | undefined;
}

function normalizeRoot(root: string): string | null {
  try {
    return realpathSync(resolve(root));
  } catch {
    return null;
  }
}

function isContainedPath(realCandidate: string, realRoot: string): boolean {
  if (realCandidate === realRoot) return true;
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  return realCandidate.startsWith(prefix);
}

export function createToolRuntimeContext(init: ToolRuntimeContextInit): ToolRuntimeContext {
  const allowedUploadRoots =
    init.allowedUploadRoots && init.allowedUploadRoots.length > 0
      ? [...init.allowedUploadRoots]
      : [process.cwd()];
  const artifactDir = init.artifactDir ?? join(getDataDir(), "artifacts");
  const snapshots = new Map<number, AxSnapshot>();
  const networkMocks = new Map<string, NetworkMockRule>();
  const dynamicTiers = new Set<TransportTier>();

  const ctx: ToolRuntimeContext = {
    pep: init.pep,
    taint: init.taint,
    distiller: init.distiller,
    framer: init.framer,
    audit: init.audit,
    auditFileStore: init.auditFileStore,
    isolatedDriverFactory: init.isolatedDriverFactory,
    dynamicTiers,
    router: init.router,
    preset: init.preset,
    activeToolsets: init.activeToolsets,
    allowedUploadRoots,
    artifactDir,
    activeTabId: undefined,
    lastSnapshot: undefined,
    snapshots,
    networkMocks,
    isKillSwitchActive: init.isKillSwitchActive,

    auditJson(entry: AuditEntryInput): AuditEntry {
      const recorded = init.audit.append(entry);
      if (init.auditFileStore) {
        try {
          init.auditFileStore.append(entry);
        } catch {
          // Keep tool execution non-blocking if persistent audit disk write fails.
        }
      }
      return recorded;
    },

    enforce(input: PolicyEvaluationInput): PolicyDecision {
      return init.pep.evaluate(input);
    },

    jsonResult(data: unknown, isError = false): CallToolResult {
      return {
        ...(isError ? { isError: true } : {}),
        content: [
          {
            type: "text",
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    },

    framedResult(data: unknown, origin: string, profile?: string): CallToolResult {
      const payload = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      return {
        content: [
          {
            type: "text",
            text: init.framer.frame(payload, { origin, profile }),
          },
        ],
      };
    },

    errorResult(error: unknown): CallToolResult {
      if (error instanceof DriverError) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  error: error.code,
                  message: error.message,
                  ...(error.capability ? { capability: error.capability } : {}),
                  ...(error.suggestedAction ? { suggestedAction: error.suggestedAction } : {}),
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({ error: "TOOL_EXECUTION_FAILED", message }, null, 2),
          },
        ],
      };
    },

    isPathInsideDir(rawPath: string, rootDir: string): boolean {
      if (!rawPath || rawPath.includes("\0")) return false;
      const realRoot = normalizeRoot(rootDir);
      if (!realRoot) return false;
      try {
        const realCandidate = realpathSync(resolve(rawPath));
        return isContainedPath(realCandidate, realRoot);
      } catch {
        return false;
      }
    },

    resolveUploadPath(rawPath: string): UploadPathValidationResult {
      if (!rawPath || rawPath.trim().length === 0 || rawPath.includes("\0")) {
        return {
          allowed: false,
          reason: "Upload path must be a non-empty string without null bytes.",
        };
      }

      const candidate = resolve(rawPath);
      let realPath: string;
      try {
        realPath = realpathSync(candidate);
      } catch {
        return {
          allowed: false,
          reason: "Upload path does not exist or cannot be resolved.",
        };
      }

      const realRoots: string[] = [];
      for (const root of allowedUploadRoots) {
        const realRoot = normalizeRoot(root);
        if (realRoot) {
          realRoots.push(realRoot);
        }
      }

      if (realRoots.length === 0) {
        return {
          allowed: false,
          reason: "No valid allowedUploadRoots are configured.",
        };
      }

      for (const realRoot of realRoots) {
        if (isContainedPath(realPath, realRoot)) {
          return { allowed: true, realPath };
        }
      }

      return {
        allowed: false,
        reason: "Upload path resolves outside configured allowedUploadRoots.",
      };
    },

    recordSnapshot(snapshot: AxSnapshot): void {
      ctx.lastSnapshot = snapshot;
      snapshots.set(snapshot.generation, snapshot);
      if (snapshots.size > MAX_STORED_SNAPSHOTS) {
        const oldestKey = snapshots.keys().next().value;
        if (oldestKey !== undefined) {
          snapshots.delete(oldestKey);
        }
      }
    },

    getSnapshot(generation: number): AxSnapshot | undefined {
      return snapshots.get(generation);
    },

    resolveTabId(explicitTabId?: string): string | undefined {
      return explicitTabId ?? ctx.activeTabId;
    },
  };

  return ctx;
}

export function extractOrigin(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export function hasUrlQueryParams(url?: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).search.length > 1;
  } catch {
    return url.includes("?");
  }
}

export function registerDiaTool<Args extends ZodRawShape>(
  server: McpServer,
  name: string,
  inputSchema: Args,
  handler: ToolCallback<Args>,
): void {
  const meta = getToolCatalogEntry(name);
  server.registerTool(
    name,
    {
      description: meta?.description ?? name,
      inputSchema,
      ...(meta ? { annotations: { ...meta.annotations } } : {}),
    },
    handler,
  );
}

export async function safeResolveTabOrigin(
  ctx: ToolRuntimeContext,
  tabId: string,
): Promise<{ origin: string; profile?: string }> {
  try {
    const driver = ctx.router.resolve("tab_list");
    const tabs = await driver.listTabs(ctx.pep.getBoundProfile());
    const found = tabs.find((t) => t.id === tabId);
    if (found) {
      const origin = extractOrigin(found.url) ?? `dia://tab/${tabId}`;
      return { origin, profile: found.profile };
    }
  } catch {
    // Fallback to opaque tab origin when tab metadata is unavailable.
  }
  return { origin: `dia://tab/${tabId}`, profile: ctx.pep.getBoundProfile() };
}
