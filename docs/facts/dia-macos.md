# Dia Browser macOS Facts

Empirical technical facts measured read-only against `/Applications/Dia.app` **v1.63.0**
(`CFBundleVersion: 94068`, built 2026-12-21, Chromium `ArcCore.framework` `159.0.8154.113`,
bundle ID `company.thebrowser.dia`).

## Tier A: Official / Stable Surfaces

### AppleScript Dictionary (`Contents/Resources/Dia.sdef`)
- `NSAppleScriptEnabled = true`, 249-line dictionary.
- **Classes:** `application` -> `windows` -> `tabs` & `profiles`.
  - `window`: `id`, `name`, `active tab`, `active profile`, `index`, `tab layout`, `minimized`, `visible`, `zoomed`.
  - `profile`: `name`, `index`, `tabs` (ordered: favorites, pinned, window tabs), `focus`.
  - `tab`: `id`, `title`, `URL`, `loading`, `isFavorite`, `isPinned`, `isFocused`, `focus`, `close`, `move to <profile>`, `execute javascript` (requires `--enable-applescript-javascript`).
- **Gotchas:**
  - Tabs belong to **profiles**, not windows (two windows on the same profile enumerate the same tabs).
  - Inside `tell application "Dia"`, the keyword `tab` resolves to class `DiaT`. Always define `set tabChar to character id 9` **outside** the `tell` block.
  - `close` returns asynchronously before Dia finishes removing the tab.
  - Enterprise MDM policy can disable AppleScript automation.

### Chrome Extensions (MV3) & Native Messaging Hosts
- MV3 only (`manifest_version: 3`). Unpacked extensions persist across restarts.
- `chrome.tabs.create({ groupId })` is rejected (`"Unexpected property: 'groupId'"`). Create the tab first, then call `chrome.tabs.group()`.
- `chrome.debugger.getTargets()` enumerates targets without attaching or showing the debug banner.
- **Verified Native Messaging Host paths in `ArcCore`:**
  1. `~/Library/Application Support/Dia/User Data/NativeMessagingHosts/<host>.json` (note `/User Data/`!)
  2. `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/<host>.json` (checked when Chrome exists)
  3. `/Library/Google/Chrome/NativeMessagingHosts/<host>.json`
  4. `/Library/Application Support/Chromium/NativeMessagingHosts/<host>.json`

## Tier B: Workable with Guardrails

- **`--remote-debugging-port=<port>`** still works on Dia's default profile (unlike Chrome 136+).
- **No `DevToolsActivePort`:** Dia never writes `DevToolsActivePort`. Always specify an explicit non-zero port (prefer `9333` over `9222`) and probe `http://127.0.0.1:<port>/json/version`.
- **Cold-launch only:** Passing `--remote-debugging-port` while Dia is already running is ignored.
- **Session-restore tab loss:** Snapshot tabs via AppleScript (`Dia.sdef`) per profile — not CDP `/json/list` — before any graceful `SIGTERM` relaunch.
- **`--user-data-dir` footgun:** Dia appends `User Data` internally. Never pass a path ending in `/User Data`.
- **Sleeping / frozen tabs:** Unloaded tabs (`pid: 0`) hang eager CDP domain initialization. Use `pid > 0` filtering and wake intentionally.
- **Focus stealing:** CDP `Page.bringToFront` activates the entire Dia app on macOS; keep `bringToFront: false` for background operations.

## Tier C: Blocked / Broken / Avoid

- **8 dev-only `Dia.sdef` commands blocked in Release builds:** `submit chat query`, `run read only tool`, `capture screenshot`, `window recording`, `automation state`, `start trace`, `stop trace`, `claude provider check`.
- **Dia Memory retired** starting in Dia v1.50.0. Dia AI assistant, Skills, Connected Apps, and Split View have no public API.
- **Broken CDP commands:** `Browser.setWindowBounds` (`resize_page`) — use `Emulation.setDeviceMetricsOverride` instead. `HeapProfiler.takeHeapSnapshot` (`take_heapsnapshot`) fails on Dia.
- **Private on-disk stores:** Encrypted with SQLCipher; never read them directly.
