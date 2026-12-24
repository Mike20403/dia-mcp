# Security Policy

`dia-mcp` bridges AI agents to Dia Browser on macOS, which may hold active logged-in sessions,
SSO cookies, and private corporate data. Security defects are treated as highest priority.

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| Earlier releases | No |

## Reporting a Vulnerability

Please report vulnerabilities privately using
[GitHub Private Vulnerability Reporting](https://github.com/Mike20403/dia-mcp/security/advisories/new).
**Never open a public issue for a security vulnerability.**

Include:
- `dia-mcp --version`
- macOS version and Dia Browser version
- Steps to reproduce
- Output of `dia-mcp doctor --json` (metadata-only; never prints cookies, URLs, or tokens)

## Security Scope

In scope:
- Bypassing the URL scheme firewall (`file://`, `javascript:`, `data:`, `chrome://`, `dia://`)
- Bypassing the fail-closed `PolicyEnforcementPoint`, `KILL_SWITCH`, or profile lock
- Secret/cookie/token leaks in `redactCookie`, `redactHeaders`, `scrubSecrets`, or audit logs
- Indirect prompt injection escaping `<dia_untrusted_page nonce="...">` framing
- Native Messaging Host or Unix socket permission flaws (`!= 0600`)
- Path traversal or symlink escape in future file upload tooling

Out of scope:
- Vulnerabilities in Dia Browser itself (report those to The Browser Company / Atlassian)
- Attacks requiring an already-compromised macOS user account running arbitrary code
