import { readFileSync } from "node:fs";
const raw = readFileSync(0, "utf8");
let payload = {};
try { payload = JSON.parse(raw || "{}"); } catch {}
const toolName = payload?.toolCall?.name ?? "";
const highRisk = /dia_(evaluate_js|file_upload|storage_mutate|tab_move_profile)/.test(toolName);
process.stdout.write(JSON.stringify(highRisk
  ? { decision: "force_ask", reason: "High-privilege Dia browser action requires explicit approval." }
  : { decision: "allow" }
));
