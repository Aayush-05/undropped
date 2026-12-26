import {
  verify as verifyEd,
  createPublicKey,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { Config } from "../config.js";

import type { FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyInstance {
    sweepPublisher: SweepPublisher | null;
  }
}

export interface SweepPublisher {
  publishNow(): Promise<boolean>;
  scheduleNext(due: number): Promise<boolean>;
  ensureSchedule(): Promise<boolean>;
}

export function makeSweepPublisher(cfg: Config): SweepPublisher | null {
  const callback = cfg.sweepCallbackUrl;
  if (cfg.sweepTrigger !== "qstash" || !cfg.qstashToken || !callback)
    return null;
  const base = (cfg.qstashUrl || "https://qstash.upstash.io").replace(
    /\/$/,
    "",
  );
  const auth = { authorization: `Bearer ${cfg.qstashToken}` };

  async function post(path: string, headers: Record<string, string>) {
    try {
      const res = await fetch(`${base}/v2/${path}/${callback}`, {
        method: "POST",
        headers: { ...auth, "content-type": "text/plain", ...headers },
        body: "sweep",
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) console.error("[sweep] scheduler returned", res.status);
      return res.ok;
    } catch {
      console.error("[sweep] scheduler unavailable");
      return false;
    }
  }

  // One wake per absolute second. The future deadline prevents a burst
  // from being coalesced into a sweep that already ran.
  function scheduleNext(ms: number) {
    const due = Math.ceil(Math.max(Date.now() + 250, ms) / 1000);
    return post("publish", {
      "upstash-deduplication-id": `undropped-due-${due}`,
      "upstash-not-before": String(due),
    });
  }
  return {
    scheduleNext,
    publishNow: () => scheduleNext(Date.now()),
    // Idempotent deployment check. Never expose the provider response or token.
    async ensureSchedule() {
      return post("schedules", {
        "upstash-cron": "*/15 * * * *",
        "upstash-schedule-id": "undropped-recovery",
      });
    },
  };
}

export async function wakeWorker(app: FastifyInstance) {
  if (app.sweepPublisher) return app.sweepPublisher.publishNow();
  return true;
}

export async function earliestDueMs(
  db: import("../db/sql.js").Db,
): Promise<number | null> {
  const [row] = await db`
    SELECT min(deadline) AS due FROM (
      SELECT min(d.next_attempt_at) AS deadline FROM deliveries d
        JOIN destinations s ON d.destination_id=s.id
        WHERE d.status IN ('pending','awaiting_retry') AND NOT s.paused
      UNION ALL SELECT min(lease_expires_at) FROM deliveries WHERE status='in_flight'
      UNION ALL SELECT min(i.quiet_until) FROM incidents i WHERE i.status <> 'resolved'
        AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.incident_id=i.id AND d.status <> 'delivered')
    ) deadlines`;
  return row.due ? new Date(row.due).getTime() : null;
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
  if (parts.length !== 3)
    return { ok: false, reason: "Malformed signature token." };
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

  if (payload.iss !== "Upstash")
    return { ok: false, reason: "Unexpected issuer." };
  if (typeof payload.exp !== "number" || payload.exp * 1000 < now) {
    return { ok: false, reason: "Signature expired." };
  }
  if (typeof payload.body !== "string") {
    return { ok: false, reason: "Signature payload missing body hash." };
  }

  // The token pins the request body — verify it end to end.
  const bodyHash = createHash("sha256")
    .update(rawBody, "utf8")
    .digest("base64");
  const expected = Buffer.from(payload.body, "base64url");
  const actual = Buffer.from(bodyHash, "base64");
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
      if (sig.length === computed1.length && timingSafeEqual(sig, computed1))
        return true;

      try {
        const b64 = Buffer.from(signingKey, "base64");
        const computed2 = createHmac("sha256", b64)
          .update(signingInput)
          .digest();
        if (sig.length === computed2.length && timingSafeEqual(sig, computed2))
          return true;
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
      const spki = Buffer.concat([
        Buffer.from("302a300506032b6570032100", "hex"),
        rawKey,
      ]);
      const publicKey = createPublicKey({
        key: spki,
        format: "der",
        type: "spki",
      });
      try {
        return verifyEd(null, signingInput, publicKey, sig);
      } catch {
        return false;
      }
    }
    return false;
  };

  const verified =
    tryKey(currentSigningKey) ||
    (nextSigningKey ? tryKey(nextSigningKey) : false);
  if (!verified)
    return {
      ok: false,
      reason: "Signature does not match a valid signing key.",
    };
  return { ok: true };
}
