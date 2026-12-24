#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOST_NAME = "io.github.mike20403.dia_mcp";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const hostBinaryPath = args.find((a) => a.startsWith("--binary="))?.slice("--binary=".length);
const extensionId = args
  .find((a) => a.startsWith("--extension-id="))
  ?.slice("--extension-id=".length);

if (!hostBinaryPath || !extensionId) {
  process.stderr.write(
    "Usage: install-nmh.mjs --binary=/abs/path/to/nmh-host --extension-id=<id> [--dry-run]\n",
  );
  process.exit(1);
}

const manifest = {
  name: HOST_NAME,
  description: "dia-mcp Native Messaging Host (Tier 2)",
  path: hostBinaryPath,
  type: "stdio",
  allowed_origins: [`chrome-extension://${extensionId}/`],
};

const home = homedir();
const targets = [
  join(home, "Library/Application Support/Dia/User Data/NativeMessagingHosts"),
  join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts"),
];

for (const dir of targets) {
  const filePath = join(dir, `${HOST_NAME}.json`);
  const shouldInstall = dir.includes("/Dia/") || existsSync(join(dir, ".."));
  if (!shouldInstall) continue;
  if (dryRun) {
    process.stdout.write(`[dry-run] Would write ${filePath}\n`);
    continue;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(filePath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`Wrote ${filePath}\n`);
}
