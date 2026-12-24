export {
  exportOtelTrace,
  verifyAuditLog,
  type AuditVerificationResult,
  type OtelSpan,
} from "./audit-cli.js";
export {
  TabLeaseManager,
  type TabLease,
  type TabLeaseManagerOptions,
  type WindowOwner,
} from "./daemon.js";
export { getDataDir, getKillSwitchPath, runDoctor, type DoctorReport } from "./doctor.js";
export {
  buildInstallPlan,
  installForClient,
  type InstallOptions,
  type InstallPlanItem,
  type InstallResult,
  type SupportedClient,
} from "./installer.js";
export {
  createDiaMcpServer,
  type DiaMcpServerHandle,
  type DiaMcpServerOptions,
} from "./server.js";
export {
  FULL_TOOL_CATALOG,
  MVP_TOOL_CATALOG,
  TOOLSET_PRESETS,
  getToolCatalogEntry,
  resolveToolsets,
  type ToolAnnotationMeta,
  type ToolCatalogEntry,
  type ToolsetName,
  type ToolsetPreset,
} from "./toolsets.js";
