export { getDataDir, getKillSwitchPath, runDoctor, type DoctorReport } from "./doctor.js";
export {
  buildInstallPlan,
  type InstallPlanItem,
  type SupportedClient,
} from "./installer.js";
export {
  createDiaMcpServer,
  type DiaMcpServerHandle,
  type DiaMcpServerOptions,
} from "./server.js";
export {
  MVP_TOOL_CATALOG,
  TOOLSET_PRESETS,
  resolveToolsets,
  type ToolAnnotationMeta,
  type ToolCatalogEntry,
  type ToolsetName,
  type ToolsetPreset,
} from "./toolsets.js";
