import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const raw = readFileSync(0, "utf8");
let payload = {};
try {
  payload = JSON.parse(raw || "{}");
} catch {}

if (payload?.continuationActive === true) {
  process.stdout.write("{}");
  process.exit(0);
}

const pluginData = process.env.PLUGIN_DATA;
const sessionFile = pluginData ? join(pluginData, "active-session.json") : "";
if (!sessionFile || !existsSync(sessionFile)) {
  process.stdout.write("{}");
  process.exit(0);
}

let session = {};
try {
  session = JSON.parse(readFileSync(sessionFile, "utf8") || "{}");
} catch {
  process.stdout.write("{}");
  process.exit(0);
}

const hasNonEmpty = (value) =>
  Array.isArray(value) ? value.length > 0 : typeof value === "number" ? value > 0 : Boolean(value);

const traceAttached = Boolean(
  session?.traceActive === true ||
    hasNonEmpty(session?.activeTrace) ||
    hasNonEmpty(session?.traces),
);
const mockAttached = Boolean(
  session?.mockActive === true ||
    session?.mocksActive === true ||
    hasNonEmpty(session?.activeMocks) ||
    hasNonEmpty(session?.mocks),
);

const leftAttached = [];
if (traceAttached) leftAttached.push("trace");
if (mockAttached) leftAttached.push("mock");

if (leftAttached.length === 0) {
  process.stdout.write("{}");
  process.exit(0);
}

process.stdout.write(
  JSON.stringify({
    decision: "continue",
    reason: `dia-mcp cleanup reminder: active ${leftAttached.join(" and ")} still attached. Detach or clear it before finishing.`,
  }),
);
