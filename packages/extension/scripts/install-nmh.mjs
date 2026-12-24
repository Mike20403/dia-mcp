#!/usr/bin/env node
import { execFileSync } from "node:child_process";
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
const platform = process.platform;

if (platform === "win32") {
  const dataDir = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
  const manifestDir = join(dataDir, "dia-mcp");
  const manifestPath = join(manifestDir, `${HOST_NAME}.json`);
  const regKeys = [
    `HKCU\\Software\\TheBrowserCompany\\Dia\\NativeMessagingHosts\\${HOST_NAME}`,
    `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  ];
  if (dryRun) {
    process.stdout.write(`[dry-run] Would write ${manifestPath}\n`);
    for (const key of regKeys) {
      process.stdout.write(`[dry-run] Would register ${key} -> ${manifestPath}\n`);
    }
    process.exit(0);
  }
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  for (const key of regKeys) {
    execFileSync("reg", ["add", key, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], {
      stdio: "inherit",
    });
  }
  process.stdout.write(`Registered ${manifestPath}\n`);
  process.exit(0);
}

const targets =
  platform === "darwin"
    ? [
        join(home, "Library/Application Support/Dia/User Data/NativeMessagingHosts"),
        join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts"),
      ]
    : [
        join(home, ".config/google-chrome/NativeMessagingHosts"),
        join(home, ".config/chromium/NativeMessagingHosts"),
      ];

for (const dir of targets) {
  const filePath = join(dir, `${HOST_NAME}.json`);
  const shouldInstall =
    platform === "linux" || dir.includes("/Dia/") || existsSync(join(dir, ".."));
  if (!shouldInstall) continue;
  if (dryRun) {
    process.stdout.write(`[dry-run] Would write ${filePath}\n`);
    continue;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(filePath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`Wrote ${filePath}\n`);
}
