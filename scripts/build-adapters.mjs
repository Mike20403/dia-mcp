#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const CHECK_ONLY = process.argv.includes("--check");

const source = JSON.parse(readFileSync(join(ROOT, "adapters/shared/manifest-source.json"), "utf8"));
const rulesCore = readFileSync(join(ROOT, "adapters/shared/rules-core.md"), "utf8");
const logoSvg = readFileSync(join(ROOT, "adapters/shared/logo.svg"), "utf8");

const skillsDir = join(ROOT, "skills");
const skillNames = readdirSync(skillsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(skillsDir, d.name, "SKILL.md")))
  .map((d) => d.name)
  .sort();

const outputs = new Map();

function addFile(relPath, content) {
  outputs.set(relPath, content.endsWith("\n") ? content : `${content}\n`);
}

function addSharedSkills(targetPrefix) {
  for (const name of skillNames) {
    const content = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
    addFile(`${targetPrefix}/skills/${name}/SKILL.md`, content);
  }
}

// 1. Google Antigravity adapter (strict allowed top-level keys in plugin.json; root hooks.json)
addFile(
  "adapters/antigravity/plugin.json",
  JSON.stringify(
    {
      name: source.name,
      displayName: source.displayName,
      version: source.version,
      description: source.description,
      logo: "assets/logo.svg",
      suggestedPrompts: source.suggestedPrompts.slice(0, 3),
      author: source.author,
      homepage: source.homepage,
      repository: source.repository,
    },
    null,
    2,
  ),
);
addFile(
  "adapters/antigravity/mcp_config.json",
  JSON.stringify(
    {
      mcpServers: {
        "dia-mcp": {
          command: source.mcpCommand,
          args: source.mcpArgs,
          env: { DIA_MCP_MODE: "read-only" },
        },
      },
    },
    null,
    2,
  ),
);
addFile(
  "adapters/antigravity/hooks.json",
  JSON.stringify(
    {
      "dia-mcp": {
        SessionStart: [
          {
            type: "command",
            command: "node ./hooks/session-banner.mjs",
            timeout: 5,
          },
        ],
        PreToolUse: [
          {
            matcher: ".*dia_.*",
            hooks: [
              {
                type: "command",
                command: "node ./hooks/pre-tool-gate.mjs",
                timeout: 5,
              },
            ],
          },
        ],
        Stop: [
          {
            type: "command",
            command: "node ./hooks/stop-cleanup.mjs",
            timeout: 5,
          },
        ],
      },
    },
    null,
    2,
  ),
);
addFile(
  "adapters/antigravity/hooks/session-banner.mjs",
  `process.stdout.write(JSON.stringify({
  injectSteps: [{
    systemMessage: {
      systemMessage: "dia-mcp plugin loaded (fail-closed PEP enforced inside MCP server; default mode read-only)."
    }
  }]
}));`,
);
addFile(
  "adapters/antigravity/hooks/pre-tool-gate.mjs",
  `import { readFileSync } from "node:fs";
const raw = readFileSync(0, "utf8");
let payload = {};
try { payload = JSON.parse(raw || "{}"); } catch {}
const toolName = payload?.toolCall?.name ?? "";
const highRisk = /dia_(evaluate_js|file_upload|storage_mutate|tab_move_profile)/.test(toolName);
process.stdout.write(JSON.stringify(highRisk
  ? { decision: "force_ask", reason: "High-privilege Dia browser action requires explicit approval." }
  : { decision: "allow" }
));`,
);
addFile(
  "adapters/antigravity/hooks/stop-cleanup.mjs",
  `import { existsSync, readFileSync } from "node:fs";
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
    reason: \`dia-mcp cleanup reminder: active \${leftAttached.join(" and ")} still attached. Detach or clear it before finishing.\`,
  }),
);`,
);
addFile("adapters/antigravity/rules/AGENTS.md", rulesCore);
addFile("adapters/antigravity/assets/logo.svg", logoSvg);
addSharedSkills("adapters/antigravity");

// 2. Anthropic Claude Code adapter (.claude-plugin/ contains ONLY plugin.json)
addFile(
  "adapters/claude/.claude-plugin/plugin.json",
  JSON.stringify(
    {
      name: source.name,
      version: source.version,
      description: source.description,
      author: source.author,
      homepage: source.homepage,
      repository: source.repository,
      mcpServers: "./.mcp.json",
      hooks: "./hooks/hooks.json",
    },
    null,
    2,
  ),
);
addFile(
  "adapters/claude/.mcp.json",
  JSON.stringify(
    {
      mcpServers: {
        "dia-mcp": {
          command: source.mcpCommand,
          args: source.mcpArgs,
          env: { DIA_MCP_MODE: "read-only" },
        },
      },
    },
    null,
    2,
  ),
);
addFile(
  "adapters/claude/hooks/hooks.json",
  JSON.stringify(
    {
      hooks: {
        SessionStart: [
          {
            hooks: [{ type: "command", command: "dia-mcp doctor --json" }],
          },
        ],
      },
    },
    null,
    2,
  ),
);
addFile("adapters/claude/CLAUDE.md", rulesCore);
addSharedSkills("adapters/claude");

// 3. Cursor adapter
addFile(
  "adapters/cursor/.cursor-plugin/plugin.json",
  JSON.stringify(
    {
      name: source.name,
      version: source.version,
      description: source.description,
      author: source.author,
      skills: "./skills/",
      rules: "./rules/",
      hooks: "./hooks/hooks.json",
      mcp: "./mcp.json",
    },
    null,
    2,
  ),
);
addFile(
  "adapters/cursor/mcp.json",
  JSON.stringify(
    {
      mcpServers: {
        "dia-mcp": {
          command: source.mcpCommand,
          args: source.mcpArgs,
          env: { DIA_MCP_MODE: "read-only" },
        },
      },
    },
    null,
    2,
  ),
);
addFile(
  "adapters/cursor/rules/dia-browser.mdc",
  `---
description: Safety and workflow rules when controlling Dia Browser via dia-mcp
alwaysApply: false
---

${rulesCore}`,
);
addFile("adapters/cursor/hooks/hooks.json", JSON.stringify({ version: 1, hooks: {} }, null, 2));
addSharedSkills("adapters/cursor");

// 4. OpenAI Codex adapter
addFile(
  "adapters/codex/config.toml.snippet",
  `[mcp_servers.dia-mcp]
command = "${source.mcpCommand}"
args = ${JSON.stringify(source.mcpArgs)}

[mcp_servers.dia-mcp.env]
DIA_MCP_MODE = "read-only"`,
);
addFile("adapters/codex/AGENTS.md", rulesCore);
addSharedSkills("adapters/codex");

const drifted = [];
for (const [relPath, expected] of outputs.entries()) {
  const fullPath = join(ROOT, relPath);
  if (CHECK_ONLY) {
    if (!existsSync(fullPath) || readFileSync(fullPath, "utf8") !== expected) {
      drifted.push(relPath);
    }
  } else {
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, expected, "utf8");
  }
}

if (CHECK_ONLY) {
  if (drifted.length > 0) {
    process.stderr.write(`Adapter drift detected:\n${drifted.map((f) => `  - ${f}`).join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write(`All ${outputs.size} adapter files are up to date.\n`);
} else {
  process.stdout.write(`Generated ${outputs.size} adapter files across 4 platforms.\n`);
}
