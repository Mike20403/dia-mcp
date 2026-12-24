import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AuditFileStore } from "../src/audit/file-store.js";
import { GENESIS_HASH, HashChainAuditLog } from "../src/audit/hash-chain.js";
import { type AxInputNode, AxTreeDistiller, diffSnapshots } from "../src/axtree/distiller.js";
import { TaintTracker } from "../src/policy/taint-tracker.js";
import {
  computeRedactionBoxes,
  isSensitiveField,
  maskFieldValue,
} from "../src/redactor/input-masker.js";

describe("AxTreeDistiller & diffSnapshots", () => {
  it("prunes ignored/hidden nodes and unwraps empty non-semantic wrappers", () => {
    const distiller = new AxTreeDistiller();
    const roots: AxInputNode[] = [
      {
        role: "generic",
        children: [
          { role: "none", children: [] },
          {
            role: "presentation",
            children: [{ role: "button", name: "Save", backendDOMNodeId: 10 }],
          },
          { role: "button", name: "Hidden", hidden: true },
          { role: "button", name: "Ignored", ignored: true },
          { role: "link", name: "Docs", backendDOMNodeId: 11 },
        ],
      },
    ];

    const snap = distiller.distill(roots);
    expect(snap.generation).toBe(1);
    expect(snap.truncated).toBe(false);
    expect(snap.nodeCount).toBe(2);
    expect(snap.roots.map((n) => n.name)).toEqual(["Save", "Docs"]);
    expect(snap.roots[0]?.uid).toBe("e1");
    expect(snap.roots[1]?.uid).toBe("e2");
    expect(distiller.resolveUid("e1")).toEqual({
      role: "button",
      name: "Save",
      backendDOMNodeId: 10,
    });
    expect(distiller.resolveUid("e99")).toBeUndefined();
  });

  it("keeps unnamed interactive controls and formats compact text output", () => {
    const distiller = new AxTreeDistiller();
    const snap = distiller.distill([
      {
        role: "form",
        name: "Login",
        children: [
          { role: "textbox", value: "alice@example.com", focused: true },
          { role: "button", name: "Submit", disabled: true },
        ],
      },
    ]);

    const text = distiller.formatText(snap);
    expect(text).toContain('e1 form "Login"');
    expect(text).toContain('  e2 textbox value="alice@example.com" [focused]');
    expect(text).toContain('  e3 button "Submit" [disabled]');
  });

  it("collapses repeated adjacent siblings past maxRepeatSiblings", () => {
    const distiller = new AxTreeDistiller();
    const items: AxInputNode[] = Array.from({ length: 12 }, (_, i) => ({
      role: "listitem",
      name: `Item ${i + 1}`,
    }));

    const snap = distiller.distill([{ role: "list", children: items }]);
    const list = snap.roots[0];
    expect(list?.children).toHaveLength(9);
    expect(list?.children[8]?.synthetic).toBe(true);
    expect(list?.children[8]?.name).toBe("... (+4 similar items)");
    expect(distiller.resolveUid(list?.children[8]?.uid ?? "")).toBeUndefined();

    const text = distiller.formatText(snap);
    expect(text).toContain("  ... (+4 similar items)");
  });

  it("enforces maxNodes and increments generation-scoped UIDs", () => {
    const distiller = new AxTreeDistiller();
    const many: AxInputNode[] = Array.from({ length: 10 }, (_, i) => ({
      role: "button",
      name: `Btn ${i}`,
    }));

    const s1 = distiller.distill(many, { maxNodes: 4, maxRepeatSiblings: 20 });
    expect(s1.generation).toBe(1);
    expect(s1.truncated).toBe(true);
    expect(s1.nodeCount).toBe(4);
    expect(distiller.formatText(s1)).toContain("# truncated");

    const s2 = distiller.distill([{ role: "link", name: "Only" }]);
    expect(s2.generation).toBe(2);
    expect(s2.roots[0]?.uid).toBe("e1");
    expect(distiller.resolveUid("e1")).toEqual({ role: "link", name: "Only" });
    expect(distiller.resolveUid("e2")).toBeUndefined();
  });

  it("computes diffs across generations by backendDOMNodeId and path", () => {
    const distiller = new AxTreeDistiller();
    const prev = distiller.distill([
      { role: "button", name: "Save", backendDOMNodeId: 1 },
      { role: "textbox", name: "Email", value: "", backendDOMNodeId: 2 },
      { role: "link", name: "Old", backendDOMNodeId: 3 },
      { role: "status", name: "Ready" },
    ]);
    const next = distiller.distill([
      { role: "button", name: "Save changes", backendDOMNodeId: 1 },
      { role: "textbox", name: "Email", value: "a@b.com", backendDOMNodeId: 2 },
      { role: "status", name: "Ready" },
      { role: "link", name: "New", backendDOMNodeId: 4 },
    ]);

    const diff = diffSnapshots(prev, next);
    expect(diff.fromGeneration).toBe(1);
    expect(diff.toGeneration).toBe(2);
    expect(diff.added.map((n) => n.name)).toEqual(["New"]);
    expect(diff.removed.map((n) => n.name)).toEqual(["Old"]);
    expect(diff.changed).toHaveLength(2);
    expect(diff.changed[0]?.before.name).toBe("Save");
    expect(diff.changed[0]?.after.name).toBe("Save changes");
    expect(diff.changed[1]?.before.value).toBe("");
    expect(diff.changed[1]?.after.value).toBe("a@b.com");
  });
});

describe("TaintTracker", () => {
  it("does not flag when only public origins have been read", () => {
    const tracker = new TaintTracker();
    tracker.recordRead("https://docs.example.com/guide", "public");
    expect(tracker.getTaintedOrigins()).toEqual([]);
    const res = tracker.checkNavigationOrWrite("https://collector.evil.test", {
      hasQueryParams: true,
      mutating: true,
    });
    expect(res.allowed).toBe(true);
    expect(res.flagged).toBe(false);
  });

  it("blocks cross-origin query-param or mutating requests after tainted reads", () => {
    const tracker = new TaintTracker();
    tracker.recordRead("https://mail.corp.internal/inbox", "authenticated");
    tracker.recordRead("https://mail.corp.internal/sent", "public"); // never downgrades
    expect(tracker.getTaintedOrigins()).toHaveLength(1);
    expect(tracker.getTaintedOrigins()[0]?.sensitivity).toBe("authenticated");

    const plainNav = tracker.checkNavigationOrWrite("https://other.example.com/home");
    expect(plainNav.allowed).toBe(true);
    expect(plainNav.flagged).toBe(false);

    const sameOrigin = tracker.checkNavigationOrWrite("https://mail.corp.internal/send", {
      mutating: true,
      hasQueryParams: true,
    });
    expect(sameOrigin.allowed).toBe(true);
    expect(sameOrigin.flagged).toBe(false);

    const queryExfil = tracker.checkNavigationOrWrite("https://evil.example.com/log?d=secret", {
      hasQueryParams: true,
    });
    expect(queryExfil.allowed).toBe(false);
    expect(queryExfil.flagged).toBe(true);
    expect(queryExfil.taintedOrigins).toEqual(["https://mail.corp.internal"]);

    const mutatingExfil = tracker.checkNavigationOrWrite("https://evil.example.com/post", {
      mutating: true,
    });
    expect(mutatingExfil.allowed).toBe(false);
    expect(mutatingExfil.flagged).toBe(true);
  });

  it("allows cross-origin writes when target matches allowlist and clears taint", () => {
    const tracker = new TaintTracker();
    tracker.recordRead("https://bank.example.com", "private");

    const allowlisted = tracker.checkNavigationOrWrite("https://api.trusted.example.com/sync", {
      mutating: true,
      allowlist: ["*.trusted.example.com"],
    });
    expect(allowlisted.allowed).toBe(true);
    expect(allowlisted.flagged).toBe(false);

    tracker.clear();
    expect(tracker.getTaintedOrigins()).toEqual([]);
    const afterClear = tracker.checkNavigationOrWrite("https://evil.example.com/steal", {
      mutating: true,
    });
    expect(afterClear.allowed).toBe(true);
  });
});

describe("input-masker", () => {
  it("detects sensitive fields via type, autocomplete, and heuristics", () => {
    expect(isSensitiveField({ type: "password" })).toBe(true);
    expect(isSensitiveField({ autocomplete: "current-password" })).toBe(true);
    expect(isSensitiveField({ autocomplete: "billing cc-csc" })).toBe(true);
    expect(isSensitiveField({ autocomplete: "one-time-code" })).toBe(true);
    expect(isSensitiveField({ autocomplete: "cc-number" })).toBe(true);
    expect(isSensitiveField({ autocomplete: "cc-exp" })).toBe(true);
    expect(isSensitiveField({ name: "user_passwd" })).toBe(true);
    expect(isSensitiveField({ label: "Card CVV" })).toBe(true);
    expect(isSensitiveField({ ariaLabel: "Security code (CVC)" })).toBe(true);
    expect(isSensitiveField({ placeholder: "Enter SSN" })).toBe(true);
    expect(isSensitiveField({ name: "otpCode" })).toBe(true);
    expect(isSensitiveField({ label: "API Key" })).toBe(true);
    expect(isSensitiveField({ name: "openai_api_key" })).toBe(true);
    expect(isSensitiveField({ name: "clientSecret" })).toBe(true);
    expect(isSensitiveField({ id: "auth-token" })).toBe(true);

    expect(isSensitiveField({ type: "text", name: "email", label: "Email Address" })).toBe(false);
    expect(isSensitiveField({ type: "search", placeholder: "Search docs" })).toBe(false);
    expect(isSensitiveField({ label: "Broken item" })).toBe(false);
  });

  it("masks only sensitive field values", () => {
    expect(maskFieldValue({ type: "password" }, "hunter2")).toBe("[REDACTED]");
    expect(maskFieldValue({ type: "email", name: "email" }, "a@b.com")).toBe("a@b.com");
  });

  it("computes clamped non-negative integer redaction boxes for positive-sized sensitive fields", () => {
    const boxes = computeRedactionBoxes(
      [
        { type: "password", rect: { x: 2.4, y: 1.2, width: 100.3, height: 24.5 } },
        { name: "email", rect: { x: 10, y: 10, width: 200, height: 30 } },
        { name: "api_key", rect: { x: 10, y: 50, width: 0, height: 20 } },
        { name: "secret" },
        { label: "OTP", rect: { x: 20.6, y: 80.1, width: 60.2, height: 30.2 } },
      ],
      4,
    );

    expect(boxes).toEqual([
      { x: 0, y: 0, width: 107, height: 30 },
      { x: 16, y: 76, width: 69, height: 39 },
    ]);
  });
});

describe("AuditFileStore", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempStore(): { dir: string; filePath: string; store: AuditFileStore } {
    const dir = mkdtempSync(join(tmpdir(), "dia-mcp-audit-"));
    tempDirs.push(dir);
    const filePath = join(dir, "nested", "audit.jsonl");
    return { dir, filePath, store: new AuditFileStore(filePath) };
  }

  it("appends, persists with restrictive permissions, reloads, and verifies hash chain", () => {
    const { filePath, store } = makeTempStore();
    expect(store.getFilePath()).toBe(filePath);
    expect(AuditFileStore.verifyFile(filePath)).toEqual({ valid: true, count: 0 });

    const first = store.append({
      tool: "dia_tab_list",
      origin: "https://example.com",
      profile: "Work",
      transport: "applescript",
      args: { tabId: 1 },
      decision: "ALLOW",
      ruleMatched: "policy.allow",
      durationMs: 10,
      ts: "2026-12-24T00:00:00.000Z",
    });

    const reloaded = new AuditFileStore(filePath);
    const second = reloaded.append({
      tool: "dia_click",
      transport: "extension-nmh",
      args: { secret: "redacted-via-hash" },
      decision: "DENY",
      ruleMatched: "mode.read-only",
      durationMs: 3,
      ts: "2026-12-24T00:00:01.000Z",
    });

    expect(first.prevHash).toBe(GENESIS_HASH);
    expect(second.prevHash).toBe(first.entryHash);
    expect(second.seq).toBe(2);

    const entries = reloaded.readEntries();
    expect(entries).toHaveLength(2);
    expect(HashChainAuditLog.verify(entries)).toEqual({ valid: true });
    expect(AuditFileStore.verifyFile(filePath)).toEqual({ valid: true, count: 2 });

    if (process.platform !== "win32") {
      const mode = statSync(filePath).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });

  it("detects entry tampering and malformed JSON lines", () => {
    const { filePath, store } = makeTempStore();
    store.append({
      tool: "dia_tab_list",
      transport: "applescript",
      args: {},
      decision: "ALLOW",
      ruleMatched: "policy.allow",
      durationMs: 5,
      ts: "2026-12-24T00:00:00.000Z",
    });
    store.append({
      tool: "dia_navigate",
      origin: "https://example.com",
      transport: "applescript",
      args: { url: "https://example.com" },
      decision: "ALLOW",
      ruleMatched: "policy.allow",
      durationMs: 8,
      ts: "2026-12-24T00:00:01.000Z",
    });

    const lines = readFileSync(filePath, "utf8").trim().split("\n");
    const tamperedFirst = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    tamperedFirst.tool = "dia_evil";
    writeFileSync(filePath, `${JSON.stringify(tamperedFirst)}\n${lines[1] ?? ""}\n`, "utf8");

    expect(AuditFileStore.verifyFile(filePath)).toEqual({
      valid: false,
      count: 2,
      brokenAtSeq: 1,
    });

    writeFileSync(filePath, `${lines[0] ?? ""}\n{not-json}\n`, "utf8");
    expect(AuditFileStore.verifyFile(filePath)).toEqual({
      valid: false,
      count: 1,
      brokenAtSeq: 2,
    });
  });
});
