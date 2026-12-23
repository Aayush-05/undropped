import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";
import { inferEventType, matchesFilter, redactHeaders } from "../ingest/classify.js";

/**
 * Durable ingestion. `acceptEvent` is THE acceptance path — the HTTP
 * route and the playground both use it, so synthetic and provider
 * traffic pass through identical persistence and fan-out. The 202 is
 * only sent after the transaction inserting the event AND its delivery
 * rows has committed — an accepted event is stored, regardless of what
 * happens next.
 *
 * Duplicate POSTs are distinct events (idempotency is the receiver's
 * job); retry/replay duplicates are the consumer's job via
 * undropped-delivery-id. Both are documented guarantees.
 *
 * Rate limiting is per-IP per-minute, in process. Honest limitation:
 * with multiple processes the limit is per-process; the deployed demo
 * is a single function instance per region.
 */

export interface AcceptedEvent {
  eventId: string;
  deliveries: number;
}

export async function acceptEvent(
  db: Db,
  endpoint: { id: string; name: string },
  payload: unknown,
  headers: Record<string, string | string[] | undefined>,
): Promise<AcceptedEvent> {
  const type = inferEventType(headers, payload);
  const storedHeaders = redactHeaders(headers);
  const payloadBytes = Buffer.byteLength(JSON.stringify(payload));
  const eventId = uuidv7();

  const deliveryCount = await db.begin(async (tx) => {
    await tx`
      INSERT INTO events (id, endpoint_id, type, source, headers, payload, payload_bytes)
      VALUES (${eventId}, ${endpoint.id}, ${type}, ${endpoint.name},
              ${JSON.stringify(storedHeaders)}::jsonb, ${JSON.stringify(payload)}::jsonb,
              ${payloadBytes})`;

    // Fan out to every matching destination — INCLUDING paused ones. A
    // paused destination's deliveries are created 'pending' and simply
    // never claimed until it is resumed, so pausing can never silently
    // discard an accepted event: the delivery is visible in the queue
    // the whole time and drains on resume.
    const destinations = await tx<{ id: string; event_filter: string | null }[]>`
      SELECT id, event_filter FROM destinations`;

    let count = 0;
    for (const dest of destinations) {
      if (!matchesFilter(dest.event_filter, type)) continue;
      await tx`
        INSERT INTO deliveries (id, event_id, destination_id, next_attempt_at)
        VALUES (${uuidv7()}, ${eventId}, ${dest.id}, now())
        ON CONFLICT (event_id, destination_id) DO NOTHING`;
      count++;
    }
    return count;
  });

  return { eventId, deliveries: deliveryCount };
}

export function ingestRoutes(app: FastifyInstance, db: Db, cfg: Config): void {
  const buckets = new Map<string, { windowStart: number; count: number }>();

  const overLimit = (ip: string): boolean => {
    const now = Date.now();
    let bucket = buckets.get(ip);
    if (!bucket || now - bucket.windowStart >= 60_000) {
      bucket = { windowStart: now, count: 0 };
      buckets.set(ip, bucket);
    }
    bucket.count++;
    return bucket.count > cfg.ingestPerMinutePerIp;
  };

  app.post("/ingest/:token", async (req, reply) => {
    const ip = req.ip;
    if (overLimit(ip)) {
      return reply.status(429).send({
        error: "Rate limit exceeded for this address — events within the limit remain stored.",
      });
    }

    const token = (req.params as { token: string }).token;
    const endpoints = await db`
      SELECT id, name FROM ingest_endpoints WHERE token = ${token}`;
    if (endpoints.length === 0) {
      return reply.status(404).send({ error: "Unknown ingestion endpoint." });
    }
    const endpoint = endpoints[0] as { id: string; name: string };

    if (req.body === undefined || req.body === null) {
      return reply.status(400).send({ error: "Request body is required." });
    }

    const accepted = await acceptEvent(db, endpoint, req.body, req.headers);

    // Publish a QStash wake-up BEFORE responding — the onResponse hook is
    // unreliable in serverless (the function may freeze after res.end()).
    const publisher = (app as unknown as { sweepPublisher?: import("./sweepTrigger.js").SweepPublisher }).sweepPublisher;
    if (publisher) {
      await publisher.publishNow().catch(() => undefined);
    }

    return reply.status(202).send({
      event_id: accepted.eventId,
      deliveries: accepted.deliveries,
    });
  });
}
