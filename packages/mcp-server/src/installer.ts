import { homedir } from "node:os";
import { join } from "node:path";

export type SupportedClient = "antigravity" | "claude" | "codex" | "cursor" | "all";

export interface InstallPlanItem {
  client: Exclude<SupportedClient, "all">;
  targetPath: string;
  format: "plugin-bundle" | "mcp-json" | "toml-snippet";
  instructions: string;
}

export function buildInstallPlan(
  client: SupportedClient,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): InstallPlanItem[] {
  const claudeTarget =
    platform === "win32"
      ? join(home, "AppData", "Roaming", "Claude", "claude_desktop_config.json")
      : platform === "linux"
        ? join(home, ".config", "Claude", "claude_desktop_config.json")
        : join(home, ".claude", "plugins", "dia-mcp");

  const allItems: Record<Exclude<SupportedClient, "all">, InstallPlanItem> = {
    antigravity: {
      client: "antigravity",
      targetPath: join(home, ".gemini", "config", "plugins", "dia-mcp"),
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
      targetPath: join(home, ".codex", "config.toml"),
      format: "toml-snippet",
      instructions:
        "Append adapters/codex/config.toml.snippet and copy skills/* into ~/.agents/skills/.",
    },
    cursor: {
      client: "cursor",
      targetPath: join(home, ".cursor", "mcp.json"),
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
