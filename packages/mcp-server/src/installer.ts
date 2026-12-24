import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";

export type SupportedClient = "antigravity" | "claude" | "codex" | "cursor" | "all";

export interface InstallPlanItem {
  client: Exclude<SupportedClient, "all">;
  targetPath: string;
  format: "plugin-bundle" | "mcp-json" | "toml-snippet";
  instructions: string;
}

export interface InstallResult {
  client: Exclude<SupportedClient, "all">;
  targetPath: string;
  action: "copied" | "merged" | "appended" | "skipped" | "planned";
  changed: boolean;
  dryRun: boolean;
  message: string;
  extras?: string[];
}

export interface InstallOptions {
  client: SupportedClient;
  home?: string;
  platform?: NodeJS.Platform;
  dryRun?: boolean;
  /** Optional path to the repo/package root containing `adapters/` and `skills/`. */
  repoRoot?: string;
}

const CODEX_SECTION_RE = /^\s*\[mcp_servers\.(?:dia-mcp|"dia-mcp"|'dia-mcp')\]\s*$/m;

function selectPathJoin(home: string, platform: NodeJS.Platform): typeof join {
  if (/^[A-Za-z]:[\\/]/.test(home) || home.startsWith("\\\\")) {
    return win32.join;
  }
  if (home.startsWith("/")) {
    return posix.join;
  }
  return platform === "win32" ? win32.join : posix.join;
}

export function buildInstallPlan(
  client: SupportedClient,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): InstallPlanItem[] {
  const pathJoin = selectPathJoin(home, platform);

  const claudeTarget =
    platform === "win32"
      ? pathJoin(home, "AppData", "Roaming", "Claude", "claude_desktop_config.json")
      : platform === "linux"
        ? pathJoin(home, ".config", "Claude", "claude_desktop_config.json")
        : pathJoin(home, ".claude", "plugins", "dia-mcp");

  const allItems: Record<Exclude<SupportedClient, "all">, InstallPlanItem> = {
    antigravity: {
      client: "antigravity",
      targetPath: pathJoin(home, ".gemini", "config", "plugins", "dia-mcp"),
      format: "plugin-bundle",
      instructions:
        "Copy adapters/antigravity/ to this directory and enable dia-mcp in Antigravity Customizations.",
    },
    claude: {
      client: "claude",
      targetPath: claudeTarget,
      format: platform === "darwin" ? "plugin-bundle" : "mcp-json",
      instructions:
        platform === "darwin"
          ? "Copy adapters/claude/ (or add .mcp.json entry to Claude Desktop claude_desktop_config.json)."
          : "Merge adapters/claude/.mcp.json into Claude Desktop config (or use `claude mcp add` for Claude Code).",
    },
    codex: {
      client: "codex",
      targetPath: pathJoin(home, ".codex", "config.toml"),
      format: "toml-snippet",
      instructions:
        "Append adapters/codex/config.toml.snippet and copy skills/* into ~/.agents/skills/.",
    },
    cursor: {
      client: "cursor",
      targetPath: pathJoin(home, ".cursor", "mcp.json"),
      format: "mcp-json",
      instructions:
        "Merge adapters/cursor/mcp.json into ~/.cursor/mcp.json and copy rules/dia-browser.mdc into .cursor/rules/.",
    },
  };

  if (client === "all") {
    return Object.values(allItems);
  }
  return [allItems[client]];
}

function defaultRepoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function mergeMcpJsonFile(
  sourceSnippetPath: string,
  targetPath: string,
): Promise<{ changed: boolean }> {
  const snippetRaw = await readFile(sourceSnippetPath, "utf8");
  const snippetParsed: unknown = JSON.parse(snippetRaw);
  if (!isPlainObject(snippetParsed) || !isPlainObject(snippetParsed.mcpServers)) {
    throw new Error(`Invalid MCP snippet at "${sourceSnippetPath}": missing mcpServers object`);
  }
  const diaEntry = snippetParsed.mcpServers["dia-mcp"];
  if (diaEntry === undefined) {
    throw new Error(`Invalid MCP snippet at "${sourceSnippetPath}": missing mcpServers["dia-mcp"]`);
  }

  let existingRaw: string | undefined;
  let existingObj: Record<string, unknown> = {};

  if (existsSync(targetPath)) {
    existingRaw = await readFile(targetPath, "utf8");
    const trimmed = existingRaw.trim();
    if (trimmed.length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to parse existing JSON config at "${targetPath}": ${reason}`);
      }
      if (!isPlainObject(parsed)) {
        throw new Error(`Existing JSON config at "${targetPath}" must be a JSON object`);
      }
      existingObj = parsed;
    }
  }

  const existingServers = existingObj.mcpServers;
  if (existingServers !== undefined && !isPlainObject(existingServers)) {
    throw new Error(`Existing "mcpServers" field in "${targetPath}" must be a JSON object`);
  }

  const merged: Record<string, unknown> = {
    ...existingObj,
    mcpServers: {
      ...(existingServers ?? {}),
      "dia-mcp": diaEntry,
    },
  };

  const nextRaw = `${JSON.stringify(merged, null, 2)}\n`;
  if (existingRaw === nextRaw) {
    return { changed: false };
  }

  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, nextRaw, "utf8");
  return { changed: true };
}

async function copyFileIfChanged(sourcePath: string, targetPath: string): Promise<boolean> {
  const sourceContent = await readFile(sourcePath);
  if (existsSync(targetPath)) {
    const existingContent = await readFile(targetPath);
    if (existingContent.equals(sourceContent)) {
      return false;
    }
  }
  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, sourceContent);
  return true;
}

async function copyBundleDirectory(sourceDir: string, targetDir: string): Promise<void> {
  if (!existsSync(sourceDir)) {
    throw new Error(`Adapter bundle directory not found: "${sourceDir}"`);
  }
  await mkdir(targetDir, { recursive: true });
  await cp(sourceDir, targetDir, { recursive: true, force: true });
}

export async function installForClient(options: InstallOptions): Promise<InstallResult[]> {
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const dryRun = options.dryRun ?? false;
  const repoRoot = options.repoRoot ?? defaultRepoRoot();

  const plan = buildInstallPlan(options.client, home, platform);

  if (dryRun) {
    return plan.map((item) => ({
      client: item.client,
      targetPath: item.targetPath,
      action: "planned",
      changed: false,
      dryRun: true,
      message: item.instructions,
    }));
  }

  const results: InstallResult[] = [];

  for (const item of plan) {
    if (item.client === "antigravity") {
      const sourceDir = join(repoRoot, "adapters", "antigravity");
      await copyBundleDirectory(sourceDir, item.targetPath);
      results.push({
        client: "antigravity",
        targetPath: item.targetPath,
        action: "copied",
        changed: true,
        dryRun: false,
        message: `Copied Antigravity plugin bundle to ${item.targetPath}`,
      });
      continue;
    }

    if (item.client === "claude") {
      if (platform === "darwin") {
        const sourceDir = join(repoRoot, "adapters", "claude");
        await copyBundleDirectory(sourceDir, item.targetPath);
        results.push({
          client: "claude",
          targetPath: item.targetPath,
          action: "copied",
          changed: true,
          dryRun: false,
          message: `Copied Claude plugin bundle to ${item.targetPath}`,
        });
      } else {
        const sourceSnippet = join(repoRoot, "adapters", "claude", ".mcp.json");
        const { changed } = await mergeMcpJsonFile(sourceSnippet, item.targetPath);
        results.push({
          client: "claude",
          targetPath: item.targetPath,
          action: changed ? "merged" : "skipped",
          changed,
          dryRun: false,
          message: changed
            ? `Merged dia-mcp into Claude Desktop config at ${item.targetPath}`
            : `Claude Desktop config at ${item.targetPath} already up to date`,
        });
      }
      continue;
    }

    if (item.client === "cursor") {
      const sourceSnippet = join(repoRoot, "adapters", "cursor", "mcp.json");
      const { changed: mcpChanged } = await mergeMcpJsonFile(sourceSnippet, item.targetPath);
      const sourceRule = join(repoRoot, "adapters", "cursor", "rules", "dia-browser.mdc");
      const targetRule = join(home, ".cursor", "rules", "dia-browser.mdc");
      const ruleChanged = await copyFileIfChanged(sourceRule, targetRule);
      const changed = mcpChanged || ruleChanged;
      results.push({
        client: "cursor",
        targetPath: item.targetPath,
        action: changed ? "merged" : "skipped",
        changed,
        dryRun: false,
        message: changed
          ? `Merged dia-mcp into ${item.targetPath} and installed rule at ${targetRule}`
          : "Cursor MCP config and rule already up to date",
        extras: [targetRule],
      });
      continue;
    }

    if (item.client === "codex") {
      const snippetPath = join(repoRoot, "adapters", "codex", "config.toml.snippet");
      const snippet = (await readFile(snippetPath, "utf8")).trim();

      let existingToml = "";
      if (existsSync(item.targetPath)) {
        existingToml = await readFile(item.targetPath, "utf8");
      }

      let tomlChanged = false;
      if (!CODEX_SECTION_RE.test(existingToml)) {
        await mkdir(dirname(item.targetPath), { recursive: true });
        const prefix =
          existingToml.length === 0
            ? ""
            : existingToml.endsWith("\n\n")
              ? existingToml
              : existingToml.endsWith("\n")
                ? `${existingToml}\n`
                : `${existingToml}\n\n`;
        await writeFile(item.targetPath, `${prefix}${snippet}\n`, "utf8");
        tomlChanged = true;
      }

      const skillsSourceDir = join(repoRoot, "skills");
      const skillsTargetDir = join(home, ".agents", "skills");
      const extras: string[] = [];
      if (existsSync(skillsSourceDir)) {
        await mkdir(skillsTargetDir, { recursive: true });
        const entries = await readdir(skillsSourceDir, { withFileTypes: true });
        for (const entry of entries) {
          const srcEntry = join(skillsSourceDir, entry.name);
          const dstEntry = join(skillsTargetDir, entry.name);
          await cp(srcEntry, dstEntry, { recursive: true, force: true });
          extras.push(dstEntry);
        }
      }

      results.push({
        client: "codex",
        targetPath: item.targetPath,
        action: tomlChanged ? "appended" : "skipped",
        changed: tomlChanged,
        dryRun: false,
        message: tomlChanged
          ? `Appended [mcp_servers.dia-mcp] to ${item.targetPath} and copied ${extras.length} skill(s)`
          : `[mcp_servers.dia-mcp] already present in ${item.targetPath}; synced ${extras.length} skill(s)`,
        extras,
      });
    }
  }

  return results;
}
