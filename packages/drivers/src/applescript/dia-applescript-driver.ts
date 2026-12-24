import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  type BrowserDriver,
  type Capability,
  DriverError,
  type ProfileHandle,
  type TabHandle,
} from "../interface.js";

const execFileAsync = promisify(execFile);

export type OsascriptRunner = (script: string, timeoutMs?: number) => Promise<string>;

export const defaultOsascriptRunner: OsascriptRunner = async (script, timeoutMs = 15_000) => {
  if (process.platform !== "darwin") {
    throw new DriverError(
      "DRIVER_UNAVAILABLE",
      "Dia AppleScript driver is only available on macOS.",
    );
  }
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script], {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    throw new DriverError("OSASCRIPT_FAILED", "Failed to execute Dia AppleScript command.", {
      cause: err,
    });
  }
};

/**
 * NOTE: In Dia.sdef, the keyword `tab` resolves to class `DiaT` inside `tell application "Dia"`.
 * Always declare `set tabChar to character id 9` OUTSIDE the `tell` block.
 */
export function buildListProfilesScript(): string {
  return [
    "set tabChar to character id 9",
    "set lfChar to character id 10",
    'tell application "Dia"',
    '  set out to ""',
    "  repeat with w in windows",
    "    repeat with p in profiles of w",
    "      set pName to name of p",
    "      set pIdx to index of p",
    "      set tCount to count of tabs of p",
    "      set out to out & pName & tabChar & pIdx & tabChar & tCount & lfChar",
    "    end repeat",
    "    exit repeat",
    "  end repeat",
    "  return out",
    "end tell",
  ].join("\n");
}

export function buildListTabsScript(profileFilter?: string): string {
  const safeFilter = profileFilter ? escapeAppleScriptString(profileFilter) : "";
  return [
    "set tabChar to character id 9",
    "set lfChar to character id 10",
    `set targetProfile to "${safeFilter}"`,
    'tell application "Dia"',
    '  set out to ""',
    "  repeat with w in windows",
    "    repeat with p in profiles of w",
    "      set pName to name of p",
    '      if targetProfile is "" or pName is targetProfile then',
    "        repeat with t in tabs of p",
    "          set tId to id of t",
    "          set tTitle to title of t",
    "          set tUrl to URL of t",
    "          set tLoad to loading of t",
    "          set tFav to isFavorite of t",
    "          set tPin to isPinned of t",
    "          set tFoc to isFocused of t",
    "          set out to out & tId & tabChar & pName & tabChar & tTitle & tabChar & tUrl & tabChar & tLoad & tabChar & tFav & tabChar & tPin & tabChar & tFoc & lfChar",
    "        end repeat",
    "      end if",
    "    end repeat",
    "    exit repeat",
    "  end repeat",
    "  return out",
    "end tell",
  ].join("\n");
}

export function parseProfilesTsv(stdout: string): ProfileHandle[] {
  const seen = new Set<string>();
  const profiles: ProfileHandle[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = rawLine.split("\t");
    if (parts.length < 3) continue;
    const name = parts[0] ?? "";
    const index = Number.parseInt(parts[1] ?? "0", 10);
    const tabCount = Number.parseInt(parts[2] ?? "0", 10);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    profiles.push({
      name,
      index: Number.isNaN(index) ? profiles.length + 1 : index,
      tabCount: Number.isNaN(tabCount) ? 0 : tabCount,
    });
  }
  return profiles;
}

export function parseTabsTsv(stdout: string): TabHandle[] {
  const tabs: TabHandle[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const parts = rawLine.split("\t");
    if (parts.length < 8) continue;
    tabs.push({
      id: parts[0] ?? "",
      profile: parts[1] ?? "",
      title: parts[2] ?? "",
      url: parts[3] ?? "",
      loading: parseBool(parts[4]),
      isFavorite: parseBool(parts[5]),
      isPinned: parseBool(parts[6]),
      isFocused: parseBool(parts[7]),
    });
  }
  return tabs;
}

function parseBool(raw: string | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() === "true";
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

const APPLESCRIPT_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  "profile_list",
  "tab_list",
]);

export class DiaAppleScriptDriver implements BrowserDriver {
  readonly tier = "applescript" as const;
  readonly capabilities = APPLESCRIPT_CAPABILITIES;
  private readonly run: OsascriptRunner;

  constructor(runner: OsascriptRunner = defaultOsascriptRunner) {
    this.run = runner;
  }

  async listProfiles(): Promise<ProfileHandle[]> {
    const stdout = await this.run(buildListProfilesScript());
    return parseProfilesTsv(stdout);
  }

  async listTabs(profile?: string): Promise<TabHandle[]> {
    const stdout = await this.run(buildListTabsScript(profile));
    return parseTabsTsv(stdout);
  }
}
