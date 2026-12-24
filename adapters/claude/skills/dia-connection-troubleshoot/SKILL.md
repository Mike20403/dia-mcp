---
name: dia-connection-troubleshoot
description: Diagnose dia-mcp setup issues on macOS including Dia.app detection, AppleScript TCC permissions, Native Messaging Host paths, and kill-switch state.
---

# Dia Connection Troubleshooting

1. Run `dia-mcp doctor --json` (metadata-only; never leaks cookies or URLs).
2. Verify `killSwitchActive` is `false` (clear with `dia-mcp resume` if needed).
3. Verify `nativeMessagingHostsDirs` includes `~/Library/Application Support/Dia/User Data/NativeMessagingHosts/` (note the `/User Data/` segment!).
4. Check System Settings > Privacy & Security > Automation if macOS blocks AppleScript access to Dia.
