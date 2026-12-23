import type { Config } from "../config.js";

/**
 * Retry policy — the single classification authority used by the engine.
 *
 * Semantics (documented in README + PRODUCT.md):
 * - 2xx = delivered.
 * - 408, 429, 5xx, timeouts, connection errors = retryable with bounded
 *   exponential backoff and jitter.
 * - 3xx = non-retryable. Redirects are never followed (the destination
 *   would make delivery depend on a hop undropped cannot verify, and
 *   following redirects enables redirect-based SSRF).
 * - other 4xx = non-retryable (the request itself is invalid).
 * - Retry-After on retryable responses is honored, capped.
 * - After max_attempts the delivery enters terminal 'failed' and never
 *   retries again until a human replays it.
 *
 * undropped is at-least-once. If a destination processes a request but
 * the worker dies before recording the 2xx, the delivery is retried and
 * may arrive twice — consumers deduplicate on undropped-delivery-id.
 */

export type OutcomeClass =
  | "success"
  | "retryable"
  | "non_retryable"
  | "timeout"
  | "network_error";

export function classifyStatus(statusCode: number): OutcomeClass {
  if (statusCode >= 200 && statusCode < 300) return "success";
  if (statusCode === 408 || statusCode === 429 || statusCode >= 500) {
    return "retryable";
  }
  return "non_retryable"; // other 4xx and all 3xx
}

/** Bounded exponential backoff with ±jitter/2. attemptNumber is 1-based. */
export function backoffDelayMs(
  cfg: Config,
  attemptNumber: number,
  rand = Math.random,
): number {
  const idx = Math.min(attemptNumber - 1, cfg.retrySchedule.length - 1);
  const base = (cfg.retrySchedule[Math.max(0, idx)] ?? 1) * 1000;
  const factor = 1 + (rand() - 0.5) * cfg.jitter;
  return Math.max(0, Math.round(base * factor));
}

/**
 * Retry-After per RFC 9110: delta-seconds or HTTP-date. Returns null when
 * absent/unparseable. Values are capped — an unbounded Retry-After must
 * not stall the queue behind one destination.
 */
export function parseRetryAfter(
  value: string | null,
  capMs: number,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs)) {
    if (secs < 0) return null;
    return Math.min(Math.round(secs * 1000), capMs);
  }
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) {
    const delta = date - now;
    if (delta <= 0) return 0;
    return Math.min(delta, capMs);
  }
  return null;
}

export function retryOutcome(outcome: OutcomeClass): "retryable" | "non_retryable" {
  return outcome === "success" || outcome === "non_retryable"
    ? "non_retryable"
    : "retryable";
}
