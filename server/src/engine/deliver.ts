import { requestTimeAddressCheck } from "./ssrf.js";
import { classifyStatus, type OutcomeClass } from "./retry.js";

/**
 * One delivery attempt = one real HTTP POST.
 *
 * - Explicit per-destination timeout via AbortController.
 * - Redirects are NEVER followed (`redirect: "error"`): a 3xx becomes a
 *   terminal non-retryable failure, which is both the provider convention
 *   (Stripe/Svix/Shopify) and SSRF-safe.
 * - Response bodies are read up to responseCapBytes and the stream is
 *   cancelled — a hostile destination cannot exhaust memory.
 * - Every request carries the idempotency set: undropped-event-id,
 *   undropped-delivery-id (stable across retries and replay cycles of the
 *   same delivery), undropped-attempt-id (unique per attempt).
 * - The destination's stored headers are applied last so they can
 *   override content-type but not the idempotency identifiers.
 */

export interface DeliverRequest {
  url: string;
  timeoutMs: number;
  customHeaders: Record<string, string>;
  payload: unknown;
  eventId: string;
  deliveryId: string;
  attemptId: string;
  attemptNumber: number;
  responseCapBytes: number;
  allowPrivate: boolean;
}

export interface DeliverResult {
  outcome: OutcomeClass;
  statusCode: number | null;
  latencyMs: number | null;
  detail: string | null;
  /** Raw Retry-After header, parsed by the engine. */
  retryAfterMs: string | null;
}

const DETAIL_MAX = 512;

export async function deliver(req: DeliverRequest): Promise<DeliverResult> {
  const blocked = await requestTimeAddressCheck(req.url, req.allowPrivate);
  if (blocked) {
    // Not retried: the address set is what the guard exists to refuse.
    return {
      outcome: "non_retryable",
      statusCode: null,
      latencyMs: null,
      detail: `Blocked before send: ${blocked}`,
      retryAfterMs: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  const started = performance.now();
  try {
    const res = await fetch(req.url, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "undropped-event-id": req.eventId,
        "undropped-delivery-id": req.deliveryId,
        "undropped-attempt-id": req.attemptId,
        "undropped-attempt-number": String(req.attemptNumber),
        ...req.customHeaders,
      },
      body: JSON.stringify(req.payload),
    });

    const body = await readCapped(res, req.responseCapBytes);
    const latencyMs = Math.round(performance.now() - started);
    const outcome: OutcomeClass = classifyStatus(res.status);

    let detail: string | null = null;
    if (outcome !== "success") {
      const excerpt = body.replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX);
      detail = excerpt
        ? `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""} — ${excerpt}`
        : `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`;
    } else {
      const excerpt = body.replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX);
      if (excerpt) detail = `200 — ${excerpt}`;
    }

    return {
      outcome,
      statusCode: res.status,
      latencyMs,
      detail,
      retryAfterMs: res.headers.get("retry-after"),
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    if (controller.signal.aborted) {
      return {
        outcome: "timeout",
        statusCode: null,
        latencyMs,
        detail: `Destination did not respond within ${req.timeoutMs}ms.`,
        retryAfterMs: null,
      };
    }
    return {
      outcome: "network_error",
      statusCode: null,
      latencyMs,
      detail: `Connection failed before a response arrived: ${describeError(err)}`,
      retryAfterMs: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readCapped(res: Response, cap: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      chunks.push(value);
      if (total >= cap) {
        await reader.cancel();
        break;
      }
    }
  } catch {
    // A mid-read error still leaves us with whatever arrived.
  }
  const joined = new Uint8Array(Math.min(total, cap));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, joined.byteLength - offset);
    if (take <= 0) break;
    joined.set(c.subarray(0, take), offset);
    offset += take;
  }
  return new TextDecoder().decode(joined);
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as NodeJS.ErrnoException).cause as
      | NodeJS.ErrnoException
      | undefined;
    if (cause?.code) return `${err.message} (${cause.code})`;
    return err.message;
  }
  return String(err);
}
