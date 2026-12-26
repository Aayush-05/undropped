/**
 * Event classification at ingest: an event's type comes from provider
 * headers first (GitHub's x-github-event, Shopify's x-shopify-topic),
 * then from top-level payload keys. Headers with credentials are
 * redacted before storage; per-request HMAC signatures are kept (they
 * are not credentials and are needed to show verification information).
 */

const TYPE_HEADERS = ["x-github-event", "x-shopify-topic", "x-event-type"];
const TYPE_PAYLOAD_KEYS = ["type", "event", "event_type", "topic"];

export function inferEventType(
  headers: Record<string, string | string[] | undefined>,
  payload: unknown,
): string {
  for (const name of TYPE_HEADERS) {
    const v = headers[name];
    const value = Array.isArray(v) ? v[0] : v;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  if (
    payload !== null &&
    typeof payload === "object" &&
    !Array.isArray(payload)
  ) {
    for (const key of TYPE_PAYLOAD_KEYS) {
      const v = (payload as Record<string, unknown>)[key];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return "unknown";
}

const REDACTED_HEADERS = new Set([
  "authorization",
  "cookie",
  "x-api-key",
  "proxy-authorization",
]);

export function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    const v = Array.isArray(value) ? value.join(", ") : (value ?? "");
    if (
      /^(x-vercel-|x-forwarded-|x-real-ip|forwarded|cf-connecting-ip)/.test(
        lower,
      )
    )
      continue;
    out[lower] =
      REDACTED_HEADERS.has(lower) ||
      /secret|key|token|signature|cookie|auth/i.test(lower)
        ? "[redacted]"
        : v.slice(0, 512);
  }
  return out;
}

/** Comma-separated event-type prefixes; NULL means all events. */
export function matchesFilter(filter: string | null, type: string): boolean {
  if (filter === null) return true;
  const prefixes = filter
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const t = type.toLowerCase();
  return prefixes.some((p) => t.startsWith(p));
}
