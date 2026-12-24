#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { type AuditEntry, AuditFileStore, type PolicyMode } from "@dia-mcp/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { exportOtelTrace, verifyAuditLog } from "./audit-cli.js";
import { getAuditLogPath, getDataDir, getKillSwitchPath, runDoctor } from "./doctor.js";
import { type SupportedClient, installForClient } from "./installer.js";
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
      "  dia-mcp serve [--profile slim|standard|devtools|dia-power|full] [--mode read-only|standard|permissive] [--bound-profile <name>] [--cdp-port <port>] [--audit-log <path>] [--no-audit-file]",
      "  dia-mcp doctor [--json]",
      "  dia-mcp install --client <antigravity|claude|codex|cursor|all> [--dry-run]",
      "  dia-mcp audit verify <path-to-audit.jsonl>",
      "  dia-mcp trace export <path-to-audit.jsonl>",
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

  if (cmd === "audit" && args[1] === "verify") {
    const filePath = args[2];
    if (!filePath) {
      process.stderr.write("Usage: dia-mcp audit verify <path-to-audit.jsonl>\n");
      process.exitCode = 1;
      return;
    }
    const result = verifyAuditLog(filePath);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "trace" && args[1] === "export") {
    const filePath = args[2];
    if (!filePath || !existsSync(filePath)) {
      process.stderr.write("Usage: dia-mcp trace export <existing-audit.jsonl>\n");
      process.exitCode = 1;
      return;
    }
    const entries = readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as AuditEntry);
    const spans = exportOtelTrace(entries);
    process.stdout.write(`${JSON.stringify({ spans }, null, 2)}\n`);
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
    const results = await installForClient({ client: clientArg, dryRun });
    process.stdout.write(`${JSON.stringify({ dryRun, results }, null, 2)}\n`);
    return;
  }

  if (cmd === "serve") {
    const preset = (parseFlag(args, "--profile") ?? "standard") as ToolsetPreset;
    const modeArg = parseFlag(args, "--mode") as PolicyMode | undefined;
    const boundProfile = parseFlag(args, "--bound-profile");
    const cdpPort = parseFlag(args, "--cdp-port");
    if (cdpPort) {
      process.env.DIA_CDP_PORT = cdpPort;
    }

    let auditFileStore: AuditFileStore | undefined;
    if (!args.includes("--no-audit-file")) {
      const auditPath = parseFlag(args, "--audit-log") ?? getAuditLogPath();
      try {
        auditFileStore = new AuditFileStore(auditPath);
      } catch {
        // Degrade gracefully to in-memory audit if audit directory is not writable.
      }
    }

    const { server, router } = createDiaMcpServer({
      preset,
      mode: modeArg,
      boundProfile,
      auditFileStore,
    });

    const shutdown = async () => {
      for (const tier of router.getActiveTiers()) {
        const driver = router.getDriverByTier(tier as Parameters<typeof router.getDriverByTier>[0]);
        if (driver?.close) {
          await driver.close().catch(() => {});
        }
      }
      process.exit(0);
    };
    process.once("SIGINT", () => {
      void shutdown();
    });
    process.once("SIGTERM", () => {
      void shutdown();
    });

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
