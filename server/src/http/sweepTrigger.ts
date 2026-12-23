import { verify as verifyEd, createPublicKey, createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Config } from "../config.js";

/**
 * QStash-triggered execution (approved production model, D8/D9).
 *
 * The deployed demo does not run a polling worker. The same tested
 * DeliveryEngine runs inside a Vercel function invoked by QStash:
 *  - every accepted event publishes an immediate (deduplicated) wake-up,
 *  - each sweep schedules a `notBefore` wake-up at the earliest
 *    next_attempt_at,
 *  - a recurring QStash schedule (janitor) guarantees a sweep at least
 *    every 15 minutes regardless of lost wake-ups,
 *  - callbacks are authenticated with Upstash's Ed25519 JWT signature —
 *    the sweep route refuses anything unsigned.
 *
 * Honest recovery statement (DEPLOYMENT.md): if Upstash is unavailable,
 * DELIVERY pauses (never acceptance — ingest keeps returning 202 with
 * durable storage). Delivery resumes when Upstash does. The janitor
 * cannot bound that window during a provider outage, because the
 * janitor itself is a QStash schedule; that is disclosed rather than
 * papered over. The Railway worker fallback has no such window.
 */


export interface SweepPublisher {
  /** Fire a deduplicated immediate sweep wake-up. */
  publishNow(): Promise<void>;
  /** Schedule a wake-up at the earliest due time (skipped past horizon). */
  scheduleNext(earliestDueMs: number): Promise<void>;
}

export function makeSweepPublisher(cfg: Config): SweepPublisher | null {
  if (cfg.sweepTrigger !== "qstash" || !cfg.qstashToken || !cfg.sweepCallbackUrl) {
    return null;
  }

  const token = cfg.qstashToken;
  const callback = cfg.sweepCallbackUrl;

  async function publish(body: object, headers: Record<string, string>): Promise<void> {
    try {
      const base = cfg.qstashUrl?.replace(/\/$/, "") ?? "https://qstash.upstash.io";
      const publishUrl = `${base}/v2/publish/${callback}`;
      console.log(`[sweep] publishing QStash wake-up: ${publishUrl.substring(0, 60)}...`);
      const res = await fetch(publishUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "text/plain",
          ...headers,
        },
        body: typeof body === "object" && "body" in body ? String(body.body) : JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        console.error(`[sweep] QStash publish failed (${res.status}) — the janitor schedule bounds recovery.`);
      } else {
        console.log(`[sweep] QStash publish accepted (${res.status})`);
      }
    } catch (err) {
      console.error(
        "[sweep] QStash publish unreachable — the janitor schedule bounds recovery:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  return {
    async publishNow() {
      // Unique dedup ID per publish — a fixed ID suppresses repeat
      // wake-ups within QStash's deduplication window, which starves the
      // sweep when events arrive in bursts.
      const stamp = Date.now();
      await publish(
        { body: "sweep" },
        { "upstash-deduplication-id": `undropped-sweep-${stamp}` },
      );
    },
    async scheduleNext(earliestDueMs: number) {
      const horizonMs = 15 * 60 * 1000; // the janitor cadence covers the rest
      const delta = earliestDueMs - Date.now();
      if (delta > horizonMs) return;
      const notBefore = Math.max(0, Math.round(delta / 1000));
      await publish(
        { body: "sweep", notBefore },
        {
          "upstash-deduplication-id": `undropped-sweep-${notBefore}`,
          "upstash-not-before": String(notBefore),
        },
      );
    },
  };
}

/** The earliest time any delivery becomes due (epoch ms), or null. */
export async function earliestDueMs(db: import("../db/sql.js").Db): Promise<number | null> {
  const rows = await db<{ due: Date | null }[]>`
    SELECT MIN(next_attempt_at) AS due FROM deliveries
    WHERE status IN ('pending', 'awaiting_retry')`;
  const due = rows[0]?.due;
  return due ? new Date(due).getTime() : null;
}

/**
 * Verify an Upstash QStash callback signature: a JWS compact JWT.
 * The global endpoint uses Ed25519 (EdDSA); the EU endpoint uses HS256
 * (HMAC-SHA256). Both are verified — the body hash is always pinned.
 */
export function verifyQstashSignature(
  token: string | undefined,
  currentSigningKey: string,
  nextSigningKey: string | null,
  rawBody: string,
  now = Date.now(),
): { ok: true } | { ok: false; reason: string } {
  if (!token) return { ok: false, reason: "Missing upstash-signature header." };

  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "Malformed signature token." };
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  // Decode the header to determine the algorithm.
  let header: { alg?: string };
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "Malformed signature header." };
  }

  let payload: { exp?: number; iss?: string; body?: string };
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "Malformed signature payload." };
  }

  if (payload.iss !== "Upstash") return { ok: false, reason: "Unexpected issuer." };
  if (typeof payload.exp !== "number" || payload.exp * 1000 < now) {
    return { ok: false, reason: "Signature expired." };
  }
  if (typeof payload.body !== "string") {
    return { ok: false, reason: "Signature payload missing body hash." };
  }

  // The token pins the request body — verify it end to end.
  const bodyHash = createHash("sha256").update(rawBody, "utf8").digest("base64");
  const expected = Buffer.from(payload.body);
  const actual = Buffer.from(bodyHash);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: "Body hash mismatch." };
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  let sig: Buffer;
  try {
    sig = Buffer.from(sigB64, "base64url");
  } catch {
    return { ok: false, reason: "Malformed signature bytes." };
  }

  const tryKey = (signingKey: string): boolean => {
    if (header.alg === "HS256") {
      // EU endpoint: HMAC-SHA256. Try both the raw key bytes (the key may
      // be a plain string, not base64) and base64-decoded.
      const raw = Buffer.from(signingKey, "utf8");
      const computed1 = createHmac("sha256", raw).update(signingInput).digest();
      if (sig.length === computed1.length && timingSafeEqual(sig, computed1)) return true;

      try {
        const b64 = Buffer.from(signingKey, "base64");
        const computed2 = createHmac("sha256", b64).update(signingInput).digest();
        if (sig.length === computed2.length && timingSafeEqual(sig, computed2)) return true;
      } catch {
        // Not valid base64 — the raw attempt above was the right one.
      }
      return false;
    }
    if (header.alg === "EdDSA") {
      // Global endpoint: the signing key is an Ed25519 public key (base64).
      let rawKey: Buffer;
      try {
        rawKey = Buffer.from(signingKey, "base64");
      } catch {
        return false;
      }
      if (rawKey.length !== 32) return false;
      const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), rawKey]);
      const publicKey = createPublicKey({ key: spki, format: "der", type: "spki" });
      try {
        return verifyEd(null, signingInput, publicKey, sig);
      } catch {
        return false;
      }
    }
    return false;
  };

  const verified = tryKey(currentSigningKey) || (nextSigningKey ? tryKey(nextSigningKey) : false);
  if (!verified) return { ok: false, reason: "Signature does not match a valid signing key." };
  return { ok: true };
}
