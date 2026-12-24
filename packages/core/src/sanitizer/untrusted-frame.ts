import { randomBytes } from "node:crypto";

export interface FrameMetadata {
  origin: string;
  profile?: string;
}

const CLOSING_TAG_PATTERN = /<\s*\/\s*dia_untrusted_page\b[^>]*>/gi;
const HIDDEN_ELEMENT_PATTERN =
  /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<[a-z0-9-]+\b[^>]*(?:aria-hidden\s*=\s*["']true["']|hidden\b|display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.0-9]))[^>]*>[\s\S]*?<\/[a-z0-9-]+>/gi;

export function stripHiddenText(raw: string): string {
  return raw
    .replace(HIDDEN_ELEMENT_PATTERN, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export class UntrustedContentFramer {
  private readonly nonce: string;

  constructor(nonce?: string) {
    this.nonce = nonce ?? randomBytes(16).toString("hex");
  }

  getNonce(): string {
    return this.nonce;
  }

  frame(content: string, metadata: FrameMetadata): string {
    const sanitized = content.replace(CLOSING_TAG_PATTERN, "[neutralized_tag]");
    const profileAttr = metadata.profile ? ` profile="${escapeAttr(metadata.profile)}"` : "";
    const originAttr = escapeAttr(metadata.origin);
    return [
      `<dia_untrusted_page nonce="${this.nonce}" origin="${originAttr}"${profileAttr}>`,
      sanitized,
      `</dia_untrusted_page nonce="${this.nonce}">`,
    ].join("\n");
  }
}

function escapeAttr(value: string): string {
  return value.replace(/["<>]/g, (ch) => {
    if (ch === '"') return "&quot;";
    if (ch === "<") return "&lt;";
    return "&gt;";
  });
}
