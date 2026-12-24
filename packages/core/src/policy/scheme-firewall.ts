const ALLOWED_SCHEMES = new Set(["http:", "https:"]);
const BLOCKED_SCHEMES = new Set([
  "file:",
  "javascript:",
  "data:",
  "blob:",
  "chrome:",
  "chrome-extension:",
  "dia:",
  "devtools:",
  "view-source:",
  "ftp:",
]);

export interface SchemeValidationOptions {
  allowAboutBlank?: boolean;
  allowLocalhost?: boolean;
}

export interface SchemeValidationResult {
  allowed: boolean;
  scheme?: string;
  origin?: string;
  reason?: string;
}

export function validateUrlScheme(
  rawUrl: string,
  options: SchemeValidationOptions = {},
): SchemeValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { allowed: false, reason: "Empty URL is not allowed" };
  }

  if (options.allowAboutBlank && trimmed.toLowerCase() === "about:blank") {
    return { allowed: true, scheme: "about:", origin: "about:blank" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { allowed: false, reason: `Malformed URL: ${trimmed}` };
  }

  const scheme = parsed.protocol.toLowerCase();
  if (BLOCKED_SCHEMES.has(scheme)) {
    return {
      allowed: false,
      scheme,
      reason: `URL scheme '${scheme}' is hard-blocked by the scheme firewall`,
    };
  }

  if (!ALLOWED_SCHEMES.has(scheme)) {
    return {
      allowed: false,
      scheme,
      reason: `URL scheme '${scheme}' is not in the allowed list (http:, https:)`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (isLoopback && options.allowLocalhost === false) {
    return {
      allowed: false,
      scheme,
      origin: parsed.origin,
      reason: "Loopback URLs are disabled by policy",
    };
  }

  return { allowed: true, scheme, origin: parsed.origin };
}
