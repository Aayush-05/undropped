import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { acceptEvent } from "./ingest.js";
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

function maskSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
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

async function incidentCounts(
  db: Db,
  destinationId: string,
  openedAt: Date,
  closedAt: Date | null,
): Promise<IncidentCounts> {
  if (closedAt === null) {
    // Open episode: everything currently unfinished for the destination,
    // plus everything delivered since the episode opened (recovered).
    const rows = await db<IncidentCounts[]>`
      SELECT COUNT(DISTINCT d.event_id)::int AS events,
             COUNT(*)::int AS deliveries,
             COUNT(*) FILTER (WHERE d.status = 'delivered')::int AS delivered,
             COUNT(*) FILTER (WHERE d.status IN ('pending','in_flight','awaiting_retry'))::int AS "awaitingRetry",
             COUNT(*) FILTER (WHERE d.status = 'failed')::int AS failed
      FROM deliveries d
      WHERE d.destination_id = ${destinationId}
        AND (d.status IN ('failed','pending','in_flight','awaiting_retry')
             OR d.delivered_at >= ${openedAt})`;
    return rows[0];
  }
  // Resolved episode: frozen window — deliveries with any attempt inside.
  // Delivered counts those that eventually succeeded (including via a
  // later replay of this episode): they were affected by it and recovered.
  const rows = await db<IncidentCounts[]>`
    SELECT COUNT(DISTINCT d.event_id)::int AS events,
           COUNT(*)::int AS deliveries,
           COUNT(*) FILTER (WHERE d.status = 'delivered')::int AS delivered,
           0 AS "awaitingRetry",
           COUNT(*) FILTER (WHERE d.status = 'failed')::int AS failed
    FROM deliveries d
    WHERE d.destination_id = ${destinationId}
      AND EXISTS (
        SELECT 1 FROM attempts a
        WHERE a.delivery_id = d.id AND a.started_at >= ${openedAt} AND a.started_at <= ${closedAt}
      )`;
  return rows[0];
}

interface IncidentRow {
  id: string;
  destination_id: string;
  destination_name: string;
  status: "recovering" | "needs_intervention" | "resolved";
  opened_at: Date;
  closed_at: Date | null;
  last_failure_at: Date | null;
  last_success_at: Date | null;
  last_error: string | null;
}

async function incidentList(db: Db): Promise<unknown[]> {
  const rows = await db<IncidentRow[]>`
    SELECT i.id, i.destination_id, dest.name AS destination_name, i.status,
           i.opened_at, i.closed_at, i.last_failure_at, i.last_success_at, i.last_error
    FROM incidents i JOIN destinations dest ON dest.id = i.destination_id
    ORDER BY (i.status = 'needs_intervention') DESC,
             (i.status = 'recovering') DESC,
             i.opened_at DESC`;
  const out = [];
  for (const r of rows) {
    const counts = await incidentCounts(db, r.destination_id, r.opened_at, r.closed_at);
    out.push({
      id: r.id,
      destinationId: r.destination_id,
      destinationName: r.destination_name,
      status: r.status,
      openedAt: r.opened_at.toISOString(),
      closedAt: r.closed_at ? r.closed_at.toISOString() : undefined,
      counts,
      lastFailure: r.last_failure_at
        ? { at: r.last_failure_at.toISOString(), reason: r.last_error ?? "Request failed" }
        : undefined,
      lastSuccessAt: r.last_success_at ? r.last_success_at.toISOString() : undefined,
    });
  }
  return out;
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

async function destinationList(db: Db, openIncidents: IncidentRow[]): Promise<unknown[]> {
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
    const incident = openIncidents.find((i) => i.destination_id === r.id);
    const health: DestinationHealth = r.paused
      ? "paused"
      : (r.counts.delivered ?? 0) + (r.counts.in_flight ?? 0) +
          (r.counts.awaiting_retry ?? 0) + (r.counts.failed ?? 0) ===
        0
        ? "idle"
        : incident?.status === "needs_intervention"
          ? "failing"
          : incident?.status === "recovering"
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
      headers: maskSensitiveHeaders(parseJson(r.headers) as Record<string, string>),
      health,
      lastDeliveryAt: iso(r.last_delivery_at ?? undefined),
      counts24h: {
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
  q: z.string().max(120).optional(),
  destination_id: z.string().uuid().optional(),
  status: z.enum(["all", "delivered", "awaiting", "failed"]).default("all"),
});

export function uiRoutes(app: FastifyInstance, db: Db, cfg: Config): void {
  /** Everything the Overview needs in one round-trip. */
  app.get("/api/overview", async () => {
    const allIncidents = await db<IncidentRow[]>`
      SELECT i.id, i.destination_id, dest.name AS destination_name, i.status,
             i.opened_at, i.closed_at, i.last_failure_at, i.last_success_at, i.last_error
      FROM incidents i JOIN destinations dest ON dest.id = i.destination_id
      WHERE i.status <> 'resolved'
      ORDER BY (i.status = 'needs_intervention') DESC, i.opened_at DESC`;
    const open = allIncidents;
    const incidentPayload = await Promise.all(
      open.map(async (r) => ({
        id: r.id,
        destinationId: r.destination_id,
        destinationName: r.destination_name,
        status: r.status,
        openedAt: r.opened_at.toISOString(),
        counts: await incidentCounts(db, r.destination_id, r.opened_at, r.closed_at),
        lastFailure: r.last_failure_at
          ? { at: r.last_failure_at.toISOString(), reason: r.last_error ?? "Request failed" }
          : undefined,
        lastSuccessAt: r.last_success_at ? r.last_success_at.toISOString() : undefined,
      })),
    );

    const destinations = await destinationList(db, open);

    const totals = await db`
      SELECT (SELECT COUNT(*)::int FROM events) AS events,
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
      destinations,
      totals: {
        events: t.events,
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
      active: list.filter((i) => (i as { status: string }).status !== "resolved"),
      resolved: list.filter((i) => (i as { status: string }).status === "resolved"),
    };
  });

  /** Destinations with derived health — the shape the dashboard reads. */
  app.get("/api/destinations", async () => {
    const open = await db<IncidentRow[]>`
      SELECT id, destination_id, status, opened_at, closed_at
      FROM incidents WHERE status <> 'resolved'`;
    return destinationList(db, open);
  });

  /** Scoped replay for an episode — failed deliveries only. */
  app.post("/api/incidents/:id/replay", async (req, reply) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id);
    const incidents = await db`
      SELECT destination_id, status, opened_at, closed_at FROM incidents WHERE id = ${id}`;
    if (incidents.length === 0) {
      return reply.status(404).send({ error: "Incident not found." });
    }
    const inc = incidents[0] as {
      destination_id: string;
      status: string;
      opened_at: Date;
      closed_at: Date | null;
    };

    const rows =
      inc.status === "resolved"
        ? await db`
            UPDATE deliveries d SET
              status = 'pending'::delivery_status, cycle = cycle + 1, attempt_count = 0,
              next_attempt_at = now(), claimed_at = NULL, lease_expires_at = NULL,
              updated_at = now()
            WHERE d.destination_id = ${inc.destination_id} AND d.status = 'failed'
              AND EXISTS (SELECT 1 FROM attempts a WHERE a.delivery_id = d.id
                          AND a.started_at >= ${inc.opened_at}
                          AND a.started_at <= ${inc.closed_at ?? inc.opened_at})
            RETURNING d.id`
        : await db`
            UPDATE deliveries SET
              status = 'pending'::delivery_status, cycle = cycle + 1, attempt_count = 0,
              next_attempt_at = now(), claimed_at = NULL, lease_expires_at = NULL,
              updated_at = now()
            WHERE destination_id = ${inc.destination_id} AND status = 'failed'
            RETURNING id`;
    return { replayed: rows.length };
  });

  app.get("/api/events", async (req) => {
    const q = EventQuery.parse(req.query ?? {});
    const rows = await db`
      SELECT e.id, e.type, e.source, ep.name AS endpoint, e.received_at, e.payload_bytes,
             (SELECT json_agg(json_build_object(
                'id', d.id, 'destinationId', d.destination_id, 'destinationName', dest.name,
                'status', d.status, 'attemptCount', d.attempt_count, 'cycle', d.cycle,
                'maxAttempts', d.max_attempts, 'nextAttemptAt', d.next_attempt_at,
                'lastStatusCode', d.last_status_code, 'lastError', d.last_error,
                'deliveredAt', d.delivered_at)
              ORDER BY dest.name)
              FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
              WHERE d.event_id = e.id) AS deliveries
      FROM events e JOIN ingest_endpoints ep ON ep.id = e.endpoint_id
      WHERE (${q.q ?? null}::text IS NULL OR
             e.type ILIKE ${"%" + (q.q ?? "") + "%"} OR
             e.source ILIKE ${"%" + (q.q ?? "") + "%"} OR
             e.id::text ILIKE ${"%" + (q.q ?? "") + "%"})
        AND (${q.destination_id ?? null}::uuid IS NULL OR EXISTS (
              SELECT 1 FROM deliveries dd
              WHERE dd.event_id = e.id AND dd.destination_id = ${q.destination_id ?? null}))
        AND (${q.status}::text = 'all' OR (
              CASE
                WHEN EXISTS (SELECT 1 FROM deliveries x WHERE x.event_id = e.id
                              AND x.status = 'failed') THEN 'failed'
                WHEN EXISTS (SELECT 1 FROM deliveries x WHERE x.event_id = e.id
                              AND x.status IN ('pending','in_flight','awaiting_retry')) THEN 'awaiting'
                ELSE 'delivered'
              END = ${q.status}::text))
      ORDER BY e.received_at DESC
      LIMIT ${q.limit}`;
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      source: r.source,
      endpoint: r.endpoint,
      receivedAt: r.received_at.toISOString(),
      payloadBytes: r.payload_bytes,
      deliveries: r.deliveries ?? [],
    }));
  });

  app.get("/api/events/:id", async (req, reply) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id);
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
             d.delivered_at, dest.name AS destination_name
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
      headers: parseJson(e.headers),
      payload: parseJson(e.payload),
      payloadBytes: e.payload_bytes,
      receivedAt: e.received_at.toISOString(),
      deliveries: deliveries.map((d) => ({
        id: d.id,
        destinationId: d.destination_id,
        destinationName: d.destination_name,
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
    const id = z.string().uuid().parse((req.params as { id: string }).id);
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
    return { id: rows[0].id, paused: rows[0].paused };
  });

  /**
   * Playground send — the real pipeline: acceptEvent for the playground
   * endpoint, fanning out to the simulator destinations through the
   * same transaction the ingest route uses.
   */
  const PlaygroundSend = z.object({
    count: z.number().int().min(1).max(100).default(1),
    size: z.enum(["normal", "large"]).default("normal"),
  });

  app.post("/api/playground/send", async (req, reply) => {
    const parsed = PlaygroundSend.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: "Invalid send request." });
    }
    const { count, size } = parsed.data;

    const endpoints = await db`
      SELECT id, name FROM ingest_endpoints WHERE token = ${cfg.playgroundToken}`;
    if (endpoints.length === 0) {
      return reply.status(409).send({ error: "Playground is not configured." });
    }
    const endpoint = endpoints[0] as { id: string; name: string };

    const types = [
      "playground.payment.succeeded",
      "playground.order.updated",
      "playground.refund.created",
    ];
    const eventIds: string[] = [];
    let deliveries = 0;
    for (let i = 0; i < count; i++) {
      const type = types[i % types.length];
      const payload =
        size === "large"
          ? { type, seq: i, note: "synthetic payload for rendering large JSON", blob: "x".repeat(120_000) }
          : { type, seq: i, amount: 1000 + i, currency: "inr" };
      const accepted = await acceptEvent(db, endpoint, payload, {
        "user-agent": "undropped-playground",
      });
      eventIds.push(accepted.eventId);
      deliveries += accepted.deliveries;
    }

    // Publish a QStash wake-up BEFORE responding (serverless-safe).
    const publisher = (app as unknown as { sweepPublisher?: import("./sweepTrigger.js").SweepPublisher }).sweepPublisher;
    if (publisher) {
      await publisher.publishNow().catch(() => undefined);
    }

    return { sent: count, eventIds: eventIds.slice(0, 5), deliveries };
  });
}
