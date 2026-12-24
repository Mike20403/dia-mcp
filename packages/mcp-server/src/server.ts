import { existsSync } from "node:fs";
import {
  type AuditFileStore,
  AxTreeDistiller,
  HashChainAuditLog,
  PolicyEnforcementPoint,
  type PolicyMode,
  TaintTracker,
  UntrustedContentFramer,
} from "@dia-mcp/core";
import {
  type BrowserDriver,
  DiaIsolatedCdpDriver,
  TransportRouter,
  createDefaultDrivers,
} from "@dia-mcp/drivers";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getKillSwitchPath } from "./doctor.js";
import { registerPrompts } from "./prompts.js";
import { registerResources } from "./resources.js";
import {
  type IsolatedDriverFactoryOptions,
  type ToolRuntimeContext,
  createToolRuntimeContext,
} from "./tools/context.js";
import { registerDevtoolsTools } from "./tools/devtools.js";
import { registerCoreGovernanceTools, registerDiaNativeTools } from "./tools/governance.js";
import { registerInteractionTools } from "./tools/interaction.js";
import { registerNavigationTools } from "./tools/navigation.js";
import { registerPerceptionTools } from "./tools/perception.js";
import { registerSessionTools } from "./tools/session.js";
import { type ToolsetPreset, resolveToolsets } from "./toolsets.js";

export interface DiaMcpServerOptions {
  mode?: PolicyMode;
  boundProfile?: string;
  preset?: ToolsetPreset;
  allowExperimental?: boolean;
  drivers?: BrowserDriver[];
  auditFileStore?: AuditFileStore;
  isolatedDriverFactory?: (opts: IsolatedDriverFactoryOptions) => BrowserDriver;
  isKillSwitchActive?: () => boolean;
  allowedUploadRoots?: string[];
  artifactDir?: string;
}

export interface DiaMcpServerHandle {
  server: McpServer;
  pep: PolicyEnforcementPoint;
  audit: HashChainAuditLog;
  router: TransportRouter;
  framer: UntrustedContentFramer;
  context: ToolRuntimeContext;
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
  const taint = new TaintTracker();
  const distiller = new AxTreeDistiller();
  const router = new TransportRouter(options.drivers ?? createDefaultDrivers());
  const preset: ToolsetPreset = options.preset ?? "standard";
  const activeToolsets = new Set(resolveToolsets(preset));

  const isolatedDriverFactory =
    options.isolatedDriverFactory ?? ((opts) => new DiaIsolatedCdpDriver(opts));

  const context = createToolRuntimeContext({
    pep,
    taint,
    distiller,
    framer,
    audit,
    auditFileStore: options.auditFileStore,
    isolatedDriverFactory,
    router,
    preset,
    activeToolsets,
    allowedUploadRoots: options.allowedUploadRoots,
    artifactDir: options.artifactDir,
    isKillSwitchActive,
  });

  const server = new McpServer({
    name: "dia-mcp",
    version: "0.1.0",
  });

  if (activeToolsets.has("core")) {
    registerSessionTools(server, context);
    registerCoreGovernanceTools(server, context);
  }
  if (activeToolsets.has("nav")) {
    registerNavigationTools(server, context);
  }
  if (activeToolsets.has("interact")) {
    registerInteractionTools(server, context);
  }
  if (activeToolsets.has("observe")) {
    registerPerceptionTools(server, context);
  }
  if (activeToolsets.has("devtools")) {
    registerDevtoolsTools(server, context);
  }
  if (activeToolsets.has("dia-native")) {
    registerDiaNativeTools(server, context);
  }

  registerResources(server, context);
  registerPrompts(server);

  return { server, pep, audit, router, framer, context };
}
