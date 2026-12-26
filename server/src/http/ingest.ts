import { wakeWorker } from "./sweepTrigger.js";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";
import {
  inferEventType,
  matchesFilter,
  redactHeaders,
} from "../ingest/classify.js";

type Headers = Record<string, string | string[] | undefined>;

// Provider events and playground batches share one atomic acceptance path.
// Filter once, then insert events and delivery jobs in two bulk statements.
export async function acceptBatch(
  db: Db,
  endpoint: { id: string; name: string },
  payloads: unknown[],
  headers: Headers,
  cfg: Config,
  batchId: string | null = null,
) {
  const events = payloads.map((payload) => ({
    id: uuidv7(),
    endpoint_id: endpoint.id,
    source: endpoint.name,
    batch_id: batchId,
    type: inferEventType(headers, payload),
    headers: redactHeaders(headers),
    payload,
    payload_bytes: Buffer.byteLength(JSON.stringify(payload)),
  }));
  return db.begin(async (tx) => {
    await tx`INSERT INTO events(id,endpoint_id,source,batch_id,type,headers,payload,payload_bytes)
      SELECT id,endpoint_id,source,batch_id,type,headers,payload,payload_bytes
      FROM jsonb_to_recordset(${JSON.stringify(events)}::text::jsonb)
        AS r(id uuid,endpoint_id uuid,source text,batch_id uuid,type text,headers jsonb,payload jsonb,payload_bytes int)`;
    const deliveries = await enqueueMatches(tx, events, cfg);
    return { eventIds: events.map((e) => e.id), deliveries };
  });
}

async function enqueueMatches(
  tx: import("postgres").TransactionSql<Record<string, unknown>>,
  events: { id: string; type: string; source: string }[],
  cfg: Config,
) {
  const destinations = await tx<
    { id: string; url: string; event_filter: string | null }[]
  >`
      SELECT id,url,event_filter FROM destinations`;
  const jobs = events.flatMap((e) =>
    destinations
      .filter((d) => {
        // Only route synthetic traffic to the instance's own receiver paths.
        const sandbox = ["sim-ok", "sim-slow", "sim-fail"].some(
          (name) => d.url === cfg.publicBaseUrl + "/simulators/" + name,
        );
        if (e.source === "playground" && !sandbox) return false;
        return matchesFilter(d.event_filter, e.type);
      })
      .map((d) => ({
        id: uuidv7(),
        event_id: e.id,
        destination_id: d.id,
        max_attempts: cfg.maxAttempts,
      })),
  );
  if (jobs.length)
    await tx`
      INSERT INTO deliveries(id,event_id,destination_id,max_attempts,next_attempt_at)
        SELECT id,event_id,destination_id,max_attempts,now()
        FROM jsonb_to_recordset(${JSON.stringify(jobs)}::text::jsonb)
        AS r(id uuid,event_id uuid,destination_id uuid,max_attempts int)`;
  return jobs.length;
}

export async function routeUnmatched(db: Db, id: string, cfg: Config) {
  return db.begin(async (tx) => {
    // Lock first, then recheck with a fresh statement snapshot after any competing request.
    const [event] = await tx<
      { id: string; type: string; source: string }[]
    >`SELECT id,type,source FROM events WHERE id=${id} FOR UPDATE`;
    if (!event) return null;
    const [existing] =
      await tx`SELECT 1 FROM deliveries WHERE event_id=${id} LIMIT 1`;
    if (existing) return -1;
    return enqueueMatches(tx, [event], cfg);
  });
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
        error:
          "Rate limit exceeded for this address — events within the limit remain stored.",
      });
    }

    const token = (req.params as { token: string }).token;
    const endpoints = await db`
      SELECT id, name FROM ingest_endpoints WHERE token = ${token}`;
    if (
      endpoints.length === 0 ||
      (endpoints[0].name === "playground" && token !== cfg.playgroundToken)
    ) {
      return reply.status(404).send({ error: "Unknown ingestion endpoint." });
    }
    const endpoint = endpoints[0] as { id: string; name: string };

    if (req.body === undefined || req.body === null) {
      return reply.status(400).send({ error: "Request body is required." });
    }

    if (typeof req.body !== "object")
      return reply.status(400).send({ error: "Send a JSON object or array." });
    const accepted = await acceptBatch(
      db,
      endpoint,
      [req.body],
      req.headers,
      cfg,
    );
    if (accepted.deliveries) await wakeWorker(app);

    return reply.status(202).send({
      event_id: accepted.eventIds[0],
      deliveries: accepted.deliveries,
    });
  });
}
