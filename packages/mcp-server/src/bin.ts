#!/usr/bin/env node
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { getDataDir, getKillSwitchPath, runDoctor } from "./doctor.js";
import { type SupportedClient, buildInstallPlan } from "./installer.js";
import { createDiaMcpServer } from "./server.js";
import type { ToolsetPreset } from "./toolsets.js";

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function printHelp(): void {
  process.stdout.write(
    [
      "dia-mcp v0.1.0 — Security-first Dia Browser MCP server & multi-agent CLI",
      "",
      "Usage:",
      "  dia-mcp serve [--profile slim|standard|devtools|dia-power|full] [--bound-profile <name>]",
      "  dia-mcp doctor [--json]",
      "  dia-mcp install --client <antigravity|claude|codex|cursor|all> [--dry-run]",
      "  dia-mcp kill",
      "  dia-mcp resume",
      "  dia-mcp --version",
      "  dia-mcp --help",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "serve";

  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return;
  }

  if (cmd === "--version" || cmd === "-v") {
    process.stdout.write("0.1.0\n");
    return;
  }

  if (cmd === "doctor") {
    const report = await runDoctor();
    if (args.includes("--json")) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(
        `dia-mcp ${report.version} | node ${report.nodeVersion} | platform ${report.platform} | ipc ${report.ipcKind}\n` +
          `Dia install: ${report.diaInstall.present ? `found (${report.diaInstall.packaging}${report.diaInstall.version ? `, ${report.diaInstall.version}` : ""})` : "not found"}\n` +
          `Kill switch: ${report.killSwitchActive ? "ACTIVE" : "off"}\n`,
      );
    }
    return;
  }

  if (cmd === "kill") {
    mkdirSync(getDataDir(), { recursive: true, mode: 0o700 });
    writeFileSync(getKillSwitchPath(), `${new Date().toISOString()}\n`, { mode: 0o600 });
    process.stdout.write(`Kill switch activated at ${getKillSwitchPath()}\n`);
    return;
  }

  if (cmd === "resume") {
    const path = getKillSwitchPath();
    if (existsSync(path)) {
      unlinkSync(path);
      process.stdout.write("Kill switch cleared.\n");
    } else {
      process.stdout.write("Kill switch was not active.\n");
    }
    return;
  }

  if (cmd === "install") {
    const clientArg = (parseFlag(args, "--client") ?? "all") as SupportedClient;
    if (!["antigravity", "claude", "codex", "cursor", "all"].includes(clientArg)) {
      process.stderr.write(`Unknown client: ${clientArg}\n`);
      process.exitCode = 1;
      return;
    }
    const dryRun = args.includes("--dry-run");
    const plan = buildInstallPlan(clientArg);
    process.stdout.write(`${JSON.stringify({ dryRun, plan }, null, 2)}\n`);
    return;
  }

  if (cmd === "serve") {
    const preset = (parseFlag(args, "--profile") ?? "standard") as ToolsetPreset;
    const boundProfile = parseFlag(args, "--bound-profile");
    const { server } = createDiaMcpServer({ preset, boundProfile });
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return;
  }

  process.stderr.write(`Unknown command: ${cmd}\n`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  process.stderr.write(`dia-mcp error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
