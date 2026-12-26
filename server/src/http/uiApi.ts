import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { redactHeaders } from "../ingest/classify.js";
import { uuidv7 } from "../db/ids.js";
import { wakeWorker } from "./sweepTrigger.js";
import { acceptBatch, routeUnmatched } from "./ingest.js";
import type { DestinationHealth } from "../types.js";

/**
 * UI-facing API. Every count, timestamp and status here is derived from
 * persisted state at read time — nothing is cached or fabricated.
 */

export interface IncidentCounts {
  events: number;
  deliveries: number;
  delivered: number;
  awaitingRetry: number;
  failed: number;
}

const SENSITIVE_HEADER_HINTS = ["auth", "key", "secret", "token", "cookie"];

function maskSensitiveHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    out[k] = SENSITIVE_HEADER_HINTS.some((h) => k.toLowerCase().includes(h))
      ? "[set]"
      : v;
  }
  return out;
}

function parseJson(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function iso(v: Date | null | undefined): string | undefined {
  return v instanceof Date ? v.toISOString() : undefined;
}

async function incidentList(db: Db, activeOnly = false) {
  const rows = await db`
    SELECT i.id,i.destination_id,i.status,i.opened_at,i.closed_at,i.last_failure_at,i.last_error,
      i.last_success_at,s.name,s.paused,
      count(d.id)::int AS total,
      count(*) FILTER (WHERE d.status='delivered')::int AS delivered,
      count(*) FILTER (WHERE d.status='delivered' AND d.cycle>1)::int AS manual,
      count(*) FILTER (WHERE d.status='failed')::int AS failed,
      count(*) FILTER (WHERE d.status IN ('pending','awaiting_retry') AND NOT s.paused
        AND d.next_attempt_at < now()-interval '15 seconds')::int AS overdue,
      min(d.next_attempt_at) FILTER (WHERE d.status IN ('pending','awaiting_retry')) AS next
    FROM incidents i JOIN destinations s ON s.id=i.destination_id
    LEFT JOIN deliveries d ON d.incident_id=i.id
    WHERE (NOT ${activeOnly} OR i.status <> 'resolved')
    GROUP BY i.id,s.id ORDER BY (i.status='resolved'),failed DESC,i.opened_at DESC`;
  return rows.map((r) => ({
    id: r.id,
    destination_id: r.destination_id,
    destinationId: r.destination_id,
    destinationName: r.name,
    status:
      r.status === "resolved"
        ? "resolved"
        : r.failed
          ? "needs_intervention"
          : "recovering",
    openedAt: iso(r.opened_at),
    closedAt: iso(r.closed_at),
    lastSuccessAt: iso(r.last_success_at),
    lastFailure: r.last_failure_at
      ? { at: iso(r.last_failure_at), reason: r.last_error }
      : undefined,
    paused: r.paused,
    nextAt: iso(r.next),
    counts: {
      events: r.total,
      deliveries: r.total,
      delivered: r.delivered,
      manual: r.manual,
      failed: r.failed,
      awaitingRetry: r.total - r.delivered - r.failed,
      overdue: r.overdue,
    },
  }));
}

interface DestinationApiRow {
  id: string;
  name: string;
  url: string;
  event_filter: string | null;
  timeout_ms: number;
  concurrency_limit: number;
  paused: boolean;
  created_at: Date;
  headers: unknown;
  counts: {
    delivered?: number;
    in_flight?: number;
    awaiting_retry?: number;
    failed?: number;
    pending?: number;
  };
  last_delivery_at?: Date | null;
}

async function destinationList(db: Db): Promise<unknown[]> {
  const rows = await db<DestinationApiRow[]>`
    SELECT d.id, d.name, d.url, d.event_filter, d.timeout_ms, d.concurrency_limit,
           d.paused, d.created_at, d.headers,
           (SELECT json_build_object(
              'delivered', COUNT(*) FILTER (WHERE status = 'delivered'),
              'in_flight', COUNT(*) FILTER (WHERE status = 'in_flight'),
              'awaiting_retry', COUNT(*) FILTER (WHERE status = 'awaiting_retry'),
              'failed', COUNT(*) FILTER (WHERE status = 'failed'),
              'pending', COUNT(*) FILTER (WHERE status = 'pending'))::jsonb
            FROM deliveries WHERE destination_id = d.id) AS counts,
           (SELECT MAX(delivered_at) FROM deliveries WHERE destination_id = d.id) AS last_delivery_at
    FROM destinations d ORDER BY d.created_at`;

  return rows.map((r) => {
    const health: DestinationHealth = r.paused
      ? "paused"
      : (r.counts.delivered ?? 0) +
            (r.counts.in_flight ?? 0) +
            (r.counts.awaiting_retry ?? 0) +
            (r.counts.failed ?? 0) ===
          0
        ? "idle"
        : r.counts.failed
          ? "failing"
          : r.counts.awaiting_retry
            ? "degraded"
            : "healthy";
    return {
      id: r.id,
      name: r.name,
      url: r.url,
      eventFilter: r.event_filter,
      timeoutMs: r.timeout_ms,
      concurrency: r.concurrency_limit,
      paused: r.paused,
      headers: maskSensitiveHeaders(
        parseJson(r.headers) as Record<string, string>,
      ),
      health,
      lastDeliveryAt: iso(r.last_delivery_at ?? undefined),
      counts24h: {
        pending: r.counts.pending ?? 0,
        delivered: r.counts.delivered ?? 0,
        inFlight: r.counts.in_flight ?? 0,
        awaitingRetry: r.counts.awaiting_retry ?? 0,
        failed: r.counts.failed ?? 0,
      },
    };
  });
}

const EventQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(200),
  paged: z.literal("1").optional(),
  batch: z.string().uuid().optional(),
  incident: z.string().uuid().optional(),
  cursor: z
    .string()
    .regex(/^\d{16}_[0-9a-f-]{36}$/)
    .optional(),
  q: z.string().max(120).optional(),
  destination_id: z.string().uuid().optional(),
  status: z
    .enum([
      "all",
      "delivered",
      "awaiting",
      "failed",
      "unmatched",
      "overdue",
      "held",
    ])
    .default("all"),
});

export function uiRoutes(app: FastifyInstance, db: Db, cfg: Config): void {
  /** Everything the Overview needs in one round-trip. */
  app.get("/api/overview", async () => {
    const [incidentPayload, destinations] = await Promise.all([
      incidentList(db, true),
      destinationList(db),
    ]);
    const totals = await db`
      SELECT (SELECT COUNT(*)::int FROM events) AS events,
             (SELECT count(*)::int FROM events e WHERE NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.event_id=e.id)) AS unmatched,
             (SELECT count(*)::int FROM deliveries d JOIN destinations dest ON d.destination_id=dest.id
              WHERE NOT dest.paused AND ((d.status IN ('pending','awaiting_retry') AND d.next_attempt_at<now()-interval '15 seconds')
              OR (d.status='in_flight' AND d.lease_expires_at<now()))) AS overdue,
             (SELECT count(*)::int FROM deliveries d JOIN destinations dest ON d.destination_id=dest.id
              WHERE dest.paused AND d.status IN ('pending','awaiting_retry')) AS held,
             (SELECT COUNT(*)::int FROM deliveries) AS deliveries,
             (SELECT COUNT(*)::int FROM deliveries WHERE status = 'delivered') AS delivered,
             (SELECT COUNT(*)::int FROM deliveries WHERE status = 'in_flight') AS inflight,
             (SELECT COUNT(*)::int FROM deliveries
               WHERE status IN ('pending','awaiting_retry')) AS awaiting,
             (SELECT COUNT(*)::int FROM deliveries WHERE status = 'failed') AS failed,
             (SELECT MAX(received_at) FROM events) AS latest_event_at`;
    const t = totals[0];

    return {
      incidents: incidentPayload,
      sandbox: Boolean(cfg.demoAccessCode),
      ingestUrl: cfg.publicBaseUrl + "/ingest/" + cfg.playgroundToken,
      worker: cfg.sweepTrigger,
      destinations,
      totals: {
        events: t.events,
        unmatched: t.unmatched,
        overdue: t.overdue,
        held: t.held,
        deliveries: t.deliveries,
        delivered: t.delivered,
        inFlight: t.inflight,
        awaiting: t.awaiting,
        failed: t.failed,
      },
      latestEventAt: iso(t.latest_event_at),
    };
  });

  app.get("/api/incidents", async () => {
    const list = await incidentList(db);
    return {
      active: list.filter(
        (i) => (i as { status: string }).status !== "resolved",
      ),
      resolved: list.filter(
        (i) => (i as { status: string }).status === "resolved",
      ),
    };
  });

  /** Destinations with derived health — the shape the dashboard reads. */
  app.get("/api/destinations", async () => {
    return destinationList(db);
  });

  /** Scoped replay for an episode — failed deliveries only. */
  app.post("/api/incidents/:id/replay", async (req) => {
    const id = z
      .string()
      .uuid()
      .parse((req.params as { id: string }).id);
    const rows = await db`
      UPDATE deliveries SET status='pending',cycle=cycle+1,attempt_count=0,
        next_attempt_at=now(),claimed_at=NULL,lease_expires_at=NULL,updated_at=now()
      WHERE incident_id=${id} AND status='failed' RETURNING id`;
    if (rows.length) await wakeWorker(app);
    return { replayed: rows.length };
  });

  app.get("/api/events", async (req) => {
    const q = EventQuery.parse(req.query ?? {});
    const [micros, cursorId] = q.cursor?.split("_") ?? [];
    const needle = "%" + (q.q ?? "") + "%";
    const rows = await db`
      SELECT e.id, e.type, e.source, ep.name AS endpoint, e.received_at, e.payload_bytes,
             (extract(epoch FROM e.received_at)*1000000)::bigint::text AS micros,
             coalesce(e.payload->>'order',e.payload->>'order_id',e.payload->>'id') AS reference,
             e.batch_id, e.payload->>'amount' AS amount,e.payload->>'currency' AS currency,
             count(*) OVER ()::int AS remaining,
             (SELECT json_agg(json_build_object(
                'id', d.id, 'destinationId', d.destination_id, 'destinationName', dest.name,
                'status', d.status, 'paused',dest.paused,'attemptCount', d.attempt_count, 'cycle', d.cycle,
                'maxAttempts', d.max_attempts, 'nextAttemptAt', d.next_attempt_at,
                'lastStatusCode', d.last_status_code, 'lastError', d.last_error,
                'deliveredAt', d.delivered_at)
              ORDER BY dest.name)
              FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
              WHERE d.event_id = e.id) AS deliveries
      FROM events e JOIN ingest_endpoints ep ON ep.id = e.endpoint_id
      WHERE (${q.q ?? null}::text IS NULL OR e.type ILIKE ${needle} OR e.source ILIKE ${needle}
        OR e.id::text ILIKE ${needle} OR e.payload::text ILIKE ${needle})
        AND (${q.batch ?? null}::uuid IS NULL OR e.batch_id=${q.batch ?? null})
        AND (${micros ?? null}::bigint IS NULL OR
             (e.received_at,e.id)<(to_timestamp(${micros ?? null}::bigint/1000000.0),${cursorId ?? null}::uuid))
        AND CASE
          WHEN ${q.status}='unmatched' THEN NOT EXISTS(SELECT 1 FROM deliveries d WHERE d.event_id=e.id)
          WHEN ${q.status}='all' AND ${q.destination_id ?? null}::uuid IS NULL AND ${q.incident ?? null}::uuid IS NULL THEN true
          ELSE EXISTS (
            SELECT 1 FROM deliveries dd JOIN destinations ds ON ds.id=dd.destination_id
            WHERE dd.event_id=e.id AND (${q.destination_id ?? null}::uuid IS NULL OR dd.destination_id=${q.destination_id ?? null})
            AND (${q.incident ?? null}::uuid IS NULL OR dd.incident_id=${q.incident ?? null})
            AND CASE ${q.status}::text
              WHEN 'failed' THEN dd.status='failed'
              WHEN 'delivered' THEN dd.status='delivered' AND (${q.destination_id ?? null}::uuid IS NOT NULL
                OR NOT EXISTS(SELECT 1 FROM deliveries x WHERE x.event_id=e.id AND x.status<>'delivered'))
              WHEN 'awaiting' THEN dd.status='in_flight' OR (NOT ds.paused AND dd.status IN ('pending','awaiting_retry'))
              WHEN 'held' THEN ds.paused AND dd.status IN ('pending','awaiting_retry')
              WHEN 'overdue' THEN NOT ds.paused AND ((dd.status IN ('pending','awaiting_retry')
                   AND dd.next_attempt_at<now()-interval '15 seconds') OR (dd.status='in_flight' AND dd.lease_expires_at<now()))
              ELSE true END)
          END
      ORDER BY e.received_at DESC,e.id DESC LIMIT ${q.limit}`;
    const items = rows.map((r) => ({
      id: r.id,
      reference: r.reference,
      batchId: r.batch_id,
      amount: r.amount,
      currency: r.currency,
      type: r.type,
      source: r.source,
      endpoint: r.endpoint,
      receivedAt: r.received_at.toISOString(),
      payloadBytes: r.payload_bytes,
      deliveries: r.deliveries ?? [],
    }));
    const last = rows.at(-1);
    return q.paged
      ? {
          items,
          remaining: last?.remaining ?? 0,
          next:
            last && last.remaining > items.length
              ? last.micros + "_" + last.id
              : null,
        }
      : items;
  });

  app.post("/api/events/:id/route", async (req, reply) => {
    const id = z.object({ id: z.string().uuid() }).parse(req.params).id;
    const count = await routeUnmatched(db, id, cfg);
    if (count === null)
      return reply.code(404).send({ error: "Event not found." });
    if (count < 0)
      return reply.code(409).send({ error: "This event is already routed." });
    if (!count)
      return reply
        .code(409)
        .send({
          error:
            "No route matches yet. Add a destination with a matching type prefix.",
        });
    await wakeWorker(app);
    return { queued: count };
  });

  app.get("/api/events/:id", async (req, reply) => {
    const id = z
      .string()
      .uuid()
      .parse((req.params as { id: string }).id);
    const rows = await db`
      SELECT e.id, e.type, e.source, e.headers, e.payload, e.payload_bytes,
             e.received_at, ep.name AS endpoint
      FROM events e JOIN ingest_endpoints ep ON ep.id = e.endpoint_id
      WHERE e.id = ${id}`;
    if (rows.length === 0) {
      return reply.status(404).send({ error: "Event not found." });
    }
    const deliveries = await db`
      SELECT d.id, d.destination_id, d.status, d.attempt_count, d.cycle,
             d.max_attempts, d.next_attempt_at, d.last_status_code, d.last_error,
             d.delivered_at, dest.name AS destination_name,dest.paused,dest.url
      FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
      WHERE d.event_id = ${id} ORDER BY dest.name`;
    const attempts = await db`
      SELECT a.id, a.delivery_id, a.attempt_number, a.cycle, a.started_at,
             a.finished_at, a.status_code, a.latency_ms, a.outcome, a.detail
      FROM attempts a JOIN deliveries d ON d.id = a.delivery_id
      WHERE d.event_id = ${id}
      ORDER BY a.delivery_id, a.cycle, a.attempt_number`;

    const e = rows[0];
    return {
      id: e.id,
      type: e.type,
      source: e.source,
      endpoint: e.endpoint,
      headers: redactHeaders(parseJson(e.headers) as Record<string, string>),
      payload: parseJson(e.payload),
      payloadBytes: e.payload_bytes,
      receivedAt: e.received_at.toISOString(),
      deliveries: deliveries.map((d) => ({
        id: d.id,
        destinationId: d.destination_id,
        destinationName: d.destination_name,
        paused: d.paused,
        url: d.url,
        status: d.status,
        attemptCount: d.attempt_count,
        cycle: d.cycle,
        maxAttempts: d.max_attempts,
        nextAttemptAt: iso(d.next_attempt_at),
        lastStatusCode: d.last_status_code,
        lastError: d.last_error,
        deliveredAt: iso(d.delivered_at),
        attempts: attempts
          .filter((a) => a.delivery_id === d.id)
          .map((a) => ({
            id: a.id,
            attemptNumber: a.attempt_number,
            cycle: a.cycle,
            startedAt: a.started_at.toISOString(),
            statusCode: a.status_code,
            latencyMs: a.latency_ms,
            outcome: a.outcome,
            detail: a.detail,
          })),
      })),
    };
  });

  /** Pause/resume — resume lets the worker drain the queue. */
  app.patch("/api/destinations/:id", async (req, reply) => {
    const id = z
      .string()
      .uuid()
      .parse((req.params as { id: string }).id);
    const parsed = z.object({ paused: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Provide { paused }." });
    }
    const rows = await db`
      UPDATE destinations SET paused = ${parsed.data.paused}
      WHERE id = ${id} RETURNING id, paused`;
    if (rows.length === 0) {
      return reply.status(404).send({ error: "Destination not found." });
    }
    if (!parsed.data.paused) await wakeWorker(app);
    return { id: rows[0].id, paused: rows[0].paused };
  });

  const sendSchema = z.object({
    count: z.number().int().min(1).max(100).default(1),
    type: z
      .enum([
        "playground.payment.succeeded",
        "playground.order.updated",
        "playground.refund.created",
      ])
      .optional(),
    size: z.enum(["normal", "large"]).default("normal"),
  });
  app.post("/api/playground/send", async (req, reply) => {
    const parsed = sendSchema.safeParse(req.body ?? {});
    if (!parsed.success)
      return reply
        .status(400)
        .send({ error: "Choose an event type and 1–100 events." });
    const { count, type, size } = parsed.data;
    if (size === "large" && count > 1)
      return reply
        .status(400)
        .send({ error: "Send large payloads one at a time." });
    const [endpoint] = await db<
      { id: string; name: string }[]
    >`SELECT id,name FROM ingest_endpoints WHERE token=${cfg.playgroundToken}`;
    if (!endpoint)
      return reply.status(409).send({ error: "Playground is not configured." });
    const batchId = uuidv7();
    const types = [
      "playground.payment.succeeded",
      "playground.order.updated",
      "playground.refund.created",
    ];
    const base = Date.now() % 1000000;
    const payloads = Array.from({ length: count }, (_, i) => ({
      type: type ?? types[i % 3],
      order: "ORD-" + String(base + i).padStart(6, "0"),
      id: "pay_" + batchId.slice(-8) + "_" + i,
      amount: [4200, 12800, 7599, 1850, 3200][i % 5],
      currency: "USD",
      ...(size === "large" ? { blob: "x".repeat(120000) } : {}),
    }));
    const accepted = await acceptBatch(
      db,
      endpoint,
      payloads,
      { "user-agent": "undropped-playground" },
      cfg,
      batchId,
    );
    if (accepted.deliveries) await wakeWorker(app);
    return { sent: count, batchId, ...accepted };
  });
}
