export interface BoundingRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FieldMetadata {
  type?: string;
  autocomplete?: string;
  name?: string;
  id?: string;
  label?: string;
  placeholder?: string;
  ariaLabel?: string;
  rect?: BoundingRect;
}

const SENSITIVE_AUTOCOMPLETE = new Set([
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-csc",
  "cc-exp",
]);

const SENSITIVE_HINT_PATTERN =
  /(?:^|[^a-z0-9])(?:password|passwd|cvv|cvc|ssn|otp|api[\s_-]*key|secret|token)(?:$|[^a-z0-9])/;

function normalizeHint(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
}

export function isSensitiveField(meta: FieldMetadata): boolean {
  if (meta.type?.trim().toLowerCase() === "password") {
    return true;
  }

  if (meta.autocomplete) {
    const tokens = meta.autocomplete.trim().toLowerCase().split(/\s+/);
    for (const token of tokens) {
      if (SENSITIVE_AUTOCOMPLETE.has(token)) {
        return true;
      }
    }
  }

  const candidates = [meta.name, meta.id, meta.label, meta.placeholder, meta.ariaLabel];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (SENSITIVE_HINT_PATTERN.test(normalizeHint(candidate))) {
      return true;
    }
  }

  return false;
}

export function maskFieldValue(meta: FieldMetadata, value: string): string {
  return isSensitiveField(meta) ? "[REDACTED]" : value;
}

export function computeRedactionBoxes(
  fields: readonly FieldMetadata[],
  paddingPx = 0,
): BoundingRect[] {
  const pad = Number.isFinite(paddingPx) ? Math.max(0, paddingPx) : 0;
  const boxes: BoundingRect[] = [];

  for (const field of fields) {
    if (!isSensitiveField(field)) continue;
    const rect = field.rect;
    if (!rect) continue;
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height)
    ) {
      continue;
    }
    if (rect.width <= 0 || rect.height <= 0) continue;

    const left = Math.max(0, Math.floor(rect.x - pad));
    const top = Math.max(0, Math.floor(rect.y - pad));
    const right = Math.max(left, Math.ceil(rect.x + rect.width + pad));
    const bottom = Math.max(top, Math.ceil(rect.y + rect.height + pad));
    const width = right - left;
    const height = bottom - top;

    if (width > 0 && height > 0) {
      boxes.push({ x: left, y: top, width, height });
    }
  }

  return boxes;
}
