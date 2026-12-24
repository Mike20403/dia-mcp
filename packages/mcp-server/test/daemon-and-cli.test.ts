import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AuditFileStore, HashChainAuditLog } from "@dia-mcp/core";
import { afterEach, describe, expect, it } from "vitest";
import { exportOtelTrace, verifyAuditLog } from "../src/audit-cli.js";
import { TabLeaseManager } from "../src/daemon.js";
import { installForClient } from "../src/installer.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("TabLeaseManager", () => {
  it("prevents concurrent conflicts and allows same-owner renewal", () => {
    let clock = 1_000;
    const manager = new TabLeaseManager({ defaultTtlMs: 5_000, now: () => clock });

    const first = manager.acquire("tab-1", "agent-a");
    expect(first.ownerKind).toBe("this_session");
    expect(first.acquiredAt).toBe(1_000);
    expect(first.expiresAt).toBe(6_000);

    expect(() => manager.acquire("tab-1", "agent-b")).toThrow(/already leased/i);

    clock = 3_000;
    const renewed = manager.acquire("tab-1", "agent-a", 10_000);
    expect(renewed.acquiredAt).toBe(1_000);
    expect(renewed.expiresAt).toBe(13_000);

    expect(() => manager.acquire("tab-1", "agent-b")).toThrow(/agent-a/);
  });

  it("releases leases safely and rejects release by another agent", () => {
    const manager = new TabLeaseManager();
    manager.acquire("tab-1", "agent-a");

    expect(() => manager.release("tab-1", "agent-b")).toThrow(/agent-a/);
    expect(manager.release("tab-1", "agent-a")).toBe(true);
    expect(manager.release("tab-1", "agent-a")).toBe(false);

    const reclaimed = manager.acquire("tab-1", "agent-b");
    expect(reclaimed.ownerId).toBe("agent-b");
  });

  it("blocks closing user-owned, unknown, and other_agent tabs via assertCanClose", () => {
    let clock = 1_000;
    const manager = new TabLeaseManager({ defaultTtlMs: 5_000, now: () => clock });

    // Unknown tab defaults to user ownership (fail-safe).
    expect(manager.getOwnership("unknown-tab", "agent-a")).toBe("user");
    expect(() => manager.assertCanClose("unknown-tab", "agent-a")).toThrow(/user/i);

    // Explicitly registered user tab cannot be acquired or closed.
    manager.registerUserTab("user-tab");
    expect(() => manager.acquire("user-tab", "agent-a")).toThrow(/user/i);
    expect(() => manager.assertCanClose("user-tab", "agent-a")).toThrow(/user/i);

    // Agent-owned tab can be closed by owner, not by other_agent.
    manager.acquire("agent-tab", "agent-a");
    expect(manager.getOwnership("agent-tab", "agent-b")).toBe("other_agent");
    expect(() => manager.assertCanClose("agent-tab", "agent-b")).toThrow(/other_agent/i);
    expect(() => manager.assertCanClose("agent-tab", "agent-a")).not.toThrow();

    // Expired lease becomes orphaned_agent and can be closed/reclaimed.
    clock = 10_000;
    expect(manager.getOwnership("agent-tab", "agent-b")).toBe("orphaned_agent");
    expect(() => manager.assertCanClose("agent-tab", "agent-b")).not.toThrow();
  });

  it("garbage collects expired leases without removing active or user tabs", () => {
    let clock = 1_000;
    const manager = new TabLeaseManager({ now: () => clock });

    manager.registerUserTab("user-tab");
    manager.acquire("short-tab", "agent-a", 2_000);
    manager.acquire("long-tab", "agent-b", 20_000);

    clock = 5_000;
    const cleaned = manager.gcExpired();
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]?.tabId).toBe("short-tab");
    expect(cleaned[0]?.ownerKind).toBe("orphaned_agent");

    expect(manager.getLease("short-tab")).toBeUndefined();
    expect(manager.getLease("long-tab")?.ownerId).toBe("agent-b");
    expect(manager.getLease("user-tab")?.ownerKind).toBe("user");
  });
});

describe("installForClient", () => {
  it("returns planned actions without touching disk on dryRun", async () => {
    const home = await makeTempDir("dia-mcp-dryrun-");
    const results = await installForClient({
      client: "all",
      home,
      platform: "darwin",
      dryRun: true,
    });

    expect(results).toHaveLength(4);
    for (const result of results) {
      expect(result.action).toBe("planned");
      expect(result.changed).toBe(false);
      expect(result.dryRun).toBe(true);
      expect(existsSync(result.targetPath)).toBe(false);
    }
  });

  it("installs antigravity plugin bundle idempotently", async () => {
    const home = await makeTempDir("dia-mcp-ag-");
    const first = await installForClient({ client: "antigravity", home, platform: "darwin" });
    expect(first[0]?.action).toBe("copied");
    const pluginJsonPath = join(home, ".gemini", "config", "plugins", "dia-mcp", "plugin.json");
    expect(existsSync(pluginJsonPath)).toBe(true);

    const second = await installForClient({ client: "antigravity", home, platform: "darwin" });
    expect(second[0]?.action).toBe("copied");
    expect(existsSync(pluginJsonPath)).toBe(true);
    expect(existsSync(join(home, ".gemini", "config", "plugins", "dia-mcp", "antigravity"))).toBe(
      false,
    );
  });

  it("installs claude plugin bundle on darwin and merges json on linux & win32", async () => {
    const macHome = await makeTempDir("dia-mcp-claude-mac-");
    const macResults = await installForClient({
      client: "claude",
      home: macHome,
      platform: "darwin",
    });
    expect(macResults[0]?.action).toBe("copied");
    expect(existsSync(join(macHome, ".claude", "plugins", "dia-mcp", ".mcp.json"))).toBe(true);

    for (const [platform, relPath] of [
      ["linux", join(".config", "Claude", "claude_desktop_config.json")],
      ["win32", join("AppData", "Roaming", "Claude", "claude_desktop_config.json")],
    ] as const) {
      const home = await makeTempDir(`dia-mcp-claude-${platform}-`);
      const configPath = join(home, relPath);
      await mkdir(dirname(configPath), { recursive: true });
      await writeFile(
        configPath,
        JSON.stringify({
          theme: "dark",
          mcpServers: {
            existingServer: { command: "node", args: ["server.js"] },
          },
        }),
        "utf8",
      );

      const res = await installForClient({ client: "claude", home, platform });
      expect(res[0]?.action).toBe("merged");

      const parsed = JSON.parse(await readFile(configPath, "utf8")) as {
        theme: string;
        mcpServers: Record<string, unknown>;
      };
      expect(parsed.theme).toBe("dark");
      expect(parsed.mcpServers.existingServer).toEqual({ command: "node", args: ["server.js"] });
      expect(parsed.mcpServers["dia-mcp"]).toBeDefined();

      const rerun = await installForClient({ client: "claude", home, platform });
      expect(rerun[0]?.changed).toBe(false);
    }
  });

  it("merges cursor mcp.json preserving existing servers and copies dia-browser.mdc", async () => {
    const home = await makeTempDir("dia-mcp-cursor-");
    const mcpPath = join(home, ".cursor", "mcp.json");
    await mkdir(dirname(mcpPath), { recursive: true });
    await writeFile(
      mcpPath,
      JSON.stringify({
        mcpServers: {
          "my-other-mcp": { command: "npx", args: ["-y", "other-mcp"] },
        },
      }),
      "utf8",
    );

    const results = await installForClient({ client: "cursor", home, platform: "darwin" });
    expect(results[0]?.action).toBe("merged");
    expect(results[0]?.changed).toBe(true);

    const parsed = JSON.parse(await readFile(mcpPath, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(parsed.mcpServers["my-other-mcp"]).toEqual({
      command: "npx",
      args: ["-y", "other-mcp"],
    });
    expect(parsed.mcpServers["dia-mcp"]).toBeDefined();

    const rulePath = join(home, ".cursor", "rules", "dia-browser.mdc");
    expect(existsSync(rulePath)).toBe(true);
    const ruleText = await readFile(rulePath, "utf8");
    expect(ruleText.length).toBeGreaterThan(0);
  });

  it("installs codex config.toml idempotently without duplicating section and copies skills", async () => {
    const home = await makeTempDir("dia-mcp-codex-");
    const configPath = join(home, ".codex", "config.toml");
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, 'model = "gpt-5"\n', "utf8");

    const first = await installForClient({ client: "codex", home, platform: "darwin" });
    expect(first[0]?.action).toBe("appended");
    expect(first[0]?.changed).toBe(true);

    const second = await installForClient({ client: "codex", home, platform: "darwin" });
    expect(second[0]?.action).toBe("skipped");
    expect(second[0]?.changed).toBe(false);

    const toml = await readFile(configPath, "utf8");
    expect(toml).toContain('model = "gpt-5"');
    const occurrences = toml.match(/\[mcp_servers\.dia-mcp\]/g) ?? [];
    expect(occurrences).toHaveLength(1);

    expect(existsSync(join(home, ".agents", "skills", "dia-web-automation", "SKILL.md"))).toBe(
      true,
    );
  });
});

describe("audit-cli", () => {
  it("verifies valid and tampered audit log files", async () => {
    const dir = await makeTempDir("dia-mcp-audit-");
    const logPath = join(dir, "audit.jsonl");
    const store = new AuditFileStore(logPath);

    store.append({
      tool: "dia_tab_list",
      origin: "https://example.com",
      profile: "Work",
      transport: "applescript",
      args: { windowId: 1 },
      decision: "ALLOW",
      ruleMatched: "ALLOW_READ_ONLY",
      durationMs: 12,
      ts: "2026-12-24T10:00:00.000Z",
    });
    store.append({
      tool: "dia_navigate",
      origin: "https://bank.example",
      profile: "Work",
      transport: "applescript",
      args: { url: "https://bank.example" },
      decision: "DENY",
      ruleMatched: "DENY_SENSITIVE_DOMAIN",
      durationMs: 2,
      ts: "2026-12-24T10:00:01.000Z",
    });

    expect(verifyAuditLog(logPath)).toEqual({ valid: true, count: 2 });

    const raw = await readFile(logPath, "utf8");
    const tampered = raw.replace("DENY_SENSITIVE_DOMAIN", "ALLOW_ALL");
    await writeFile(logPath, tampered, "utf8");

    const check = verifyAuditLog(logPath);
    expect(check.valid).toBe(false);
    expect(check.brokenAtSeq).toBe(2);
  });

  it("exports OpenTelemetry spans without leaking raw secrets or args", () => {
    const log = new HashChainAuditLog();
    const secretValue = "sk-live-SUPER-SECRET-TOKEN-99999";
    const entry = log.append({
      tool: "dia_fill_form",
      origin: "https://app.example.com",
      profile: "Work",
      transport: "cdp-attach",
      args: { password: secretValue, cookie: "session=xyz123" },
      decision: "ALLOW",
      ruleMatched: "ALLOW_STANDARD",
      durationMs: 42.5,
      ts: "2026-12-24T12:00:00.000Z",
    });
    const denied = log.append({
      tool: "dia_eval",
      transport: "cdp-attach",
      args: { script: secretValue },
      decision: "DENY",
      ruleMatched: "DENY_READ_ONLY",
      durationMs: 1,
      ts: "2026-12-24T12:00:01.000Z",
    });

    // Simulate an entry carrying unexpected raw fields at runtime.
    const withLeakedField = {
      ...entry,
      args: { password: secretValue },
      authorization: `Bearer ${secretValue}`,
    };

    const spans = exportOtelTrace([withLeakedField, denied], "dia-mcp-test");
    expect(spans).toHaveLength(2);

    const [first, second] = spans;
    expect(first?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(second?.traceId).toBe(first?.traceId);
    expect(first?.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(second?.spanId).not.toBe(first?.spanId);

    expect(first?.name).toBe("dia_fill_form");
    expect(first?.status.code).toBe("OK");
    expect(BigInt(first?.endTimeUnixNano ?? "0") - BigInt(first?.startTimeUnixNano ?? "0")).toBe(
      42_500_000n,
    );
    expect(first?.attributes).toMatchObject({
      "service.name": "dia-mcp-test",
      "dia.tool": "dia_fill_form",
      "dia.decision": "ALLOW",
      "dia.rule_matched": "ALLOW_STANDARD",
      "dia.transport": "cdp-attach",
      "dia.args_hash": entry.argsHash,
      "dia.origin": "https://app.example.com",
      "dia.profile": "Work",
    });

    expect(second?.status).toEqual({ code: "ERROR", message: "DENY_READ_ONLY" });

    const serialized = JSON.stringify(spans);
    expect(serialized).not.toContain(secretValue);
    expect(serialized).not.toContain("session=xyz123");
    expect(serialized).not.toContain("authorization");
    expect(serialized).not.toContain('"args"');
  });

  it("returns empty array when exporting empty audit entries", () => {
    expect(exportOtelTrace([])).toEqual([]);
  });
});
