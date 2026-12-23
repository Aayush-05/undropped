import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";
import { assertSafeDestinationUrl, UnsafeDestinationError } from "../engine/ssrf.js";

/**
 * Admin API — used by the dashboard (M4) and the test suite.
 *
 * M3 scope decision (documented): routes are unauthenticated for local
 * development; the deployed demo gates the dashboard and API behind the
 * access code (M6). Destination custom header values are masked on read.
 */

const CreateDestination = z.object({
  name: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9._-]*$/i, "Name: letters, digits, dots, dashes."),
  url: z.string().url().max(2048),
  event_filter: z
    .string()
    .max(512)
    .regex(/^[a-zA-Z0-9._\-,]*$/, "Filter: comma-separated type prefixes.")
    .nullish(),
  timeout_ms: z.number().int().min(500).max(30_000).default(5000),
  concurrency_limit: z.number().int().min(1).max(50).default(5),
  headers: z.record(z.string().max(64), z.string().max(512)).default({}),
});

const SENSITIVE_HEADER_HINTS = ["auth", "key", "secret", "token", "cookie"];

function maskHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    out[k] = SENSITIVE_HEADER_HINTS.some((h) => k.toLowerCase().includes(h))
      ? "[set]"
      : v;
  }
  return out;
}

const ReplayRequest = z
  .object({
    ids: z.array(z.string().uuid()).max(500).optional(),
    event_id: z.string().uuid().optional(),
    destination_id: z.string().uuid().optional(),
    statuses: z.array(z.enum(["failed", "awaiting_retry"])).nonempty().optional(),
  })
  .refine(
    (v) => v.ids !== undefined || v.event_id !== undefined || v.destination_id !== undefined,
    { message: "Provide ids, event_id or destination_id." },
  );

interface DestinationRow {
  id: string;
  name: string;
  url: string;
  event_filter: string | null;
  timeout_ms: number;
  concurrency_limit: number;
  paused: boolean;
  created_at: Date;
  headers: Record<string, string>;
  counts: {
    delivered?: number;
    in_flight?: number;
    awaiting_retry?: number;
    failed?: number;
    pending?: number;
  };
}

function parseJsonbHeaders(value: unknown): Record<string, string> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, string>;
  return (value ?? {}) as Record<string, string>;
}

export function adminRoutes(app: FastifyInstance, db: Db, cfg: Config): void {
  app.get("/api/health", async () => {
    try {
      await db`SELECT 1`;
      return { status: "ok" };
    } catch {
      return { status: "degraded" };
    }
  });

  app.get("/api/destinations", async () => {
    const rows = await db<DestinationRow[]>`
      SELECT d.id, d.name, d.url, d.event_filter, d.timeout_ms, d.concurrency_limit,
             d.paused, d.created_at, d.headers,
             (SELECT json_build_object(
                'delivered', COUNT(*) FILTER (WHERE status = 'delivered'),
                'in_flight', COUNT(*) FILTER (WHERE status = 'in_flight'),
                'awaiting_retry', COUNT(*) FILTER (WHERE status = 'awaiting_retry'),
                'failed', COUNT(*) FILTER (WHERE status = 'failed'),
                'pending', COUNT(*) FILTER (WHERE status = 'pending'))::jsonb
              FROM deliveries WHERE destination_id = d.id) AS counts
      FROM destinations d
      ORDER BY d.created_at`;
    return rows.map((r) => ({
      ...r,
      headers: maskHeaders(parseJsonbHeaders(r.headers)),
    }));
  });

  app.post("/api/destinations", async (req, reply) => {
    const parsed = CreateDestination.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid destination configuration.",
        details: parsed.error.flatten(),
      });
    }
    const body = parsed.data;

    try {
      await assertSafeDestinationUrl(body.url, cfg.allowPrivateDestinationHosts);
    } catch (err) {
      if (err instanceof UnsafeDestinationError) {
        return reply.status(400).send({ error: err.message });
      }
      throw err;
    }

    const id = uuidv7();
    await db`
      INSERT INTO destinations (id, name, url, event_filter, timeout_ms, concurrency_limit, headers)
      VALUES (${id}, ${body.name.toLowerCase()}, ${body.url},
              ${body.event_filter?.trim() ? body.event_filter.trim() : null},
              ${body.timeout_ms}, ${body.concurrency_limit},
              ${JSON.stringify(body.headers)}::jsonb)`;
    const created = await db<DestinationRow[]>`SELECT * FROM destinations WHERE id = ${id}`;
    const row = created[0];
    return reply
      .status(201)
      .send({ ...row, headers: maskHeaders(parseJsonbHeaders(row.headers)) });
  });

  app.get("/api/events", async (req) => {
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(req.query ?? {});
    return db`
      SELECT e.id, e.type, e.source, e.received_at, e.payload_bytes,
             ep.name AS endpoint,
             (SELECT json_agg(json_build_object(
                'id', d.id, 'destination_id', d.destination_id,
                'destination_name', dest.name, 'status', d.status,
                'attempt_count', d.attempt_count, 'cycle', d.cycle,
                'max_attempts', d.max_attempts, 'next_attempt_at', d.next_attempt_at,
                'last_status_code', d.last_status_code, 'last_error', d.last_error,
                'delivered_at', d.delivered_at)
              ORDER BY dest.name)
              FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
              WHERE d.event_id = e.id) AS deliveries
      FROM events e JOIN ingest_endpoints ep ON ep.id = e.endpoint_id
      ORDER BY e.received_at DESC
      LIMIT ${q.limit}`;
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
      SELECT d.*, dest.name AS destination_name
      FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
      WHERE d.event_id = ${id}
      ORDER BY dest.name`;
    const attempts = await db`
      SELECT a.* FROM attempts a
      JOIN deliveries d ON d.id = a.delivery_id
      WHERE d.event_id = ${id}
      ORDER BY a.delivery_id, a.cycle, a.attempt_number`;
    return { ...rows[0], deliveries, attempts };
  });

  /**
   * Manual replay — one or many eligible deliveries. A replay starts a
   * NEW retry cycle: attempt_count resets, history is preserved. Only
   * 'failed' and 'awaiting_retry' deliveries are eligible; delivered
   * deliveries are never replayed (they may already have side effects).
   */
  app.post("/api/deliveries/replay", async (req, reply) => {
    const parsed = ReplayRequest.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid replay request.",
        details: parsed.error.flatten(),
      });
    }
    const body = parsed.data;
    const statuses = body.statuses ?? ["failed", "awaiting_retry"];

    const rows =
      body.ids !== undefined
        ? await db`
            UPDATE deliveries
            SET status = 'pending'::delivery_status,
                cycle = cycle + 1,
                attempt_count = 0,
                next_attempt_at = now(),
                claimed_at = NULL,
                lease_expires_at = NULL,
                updated_at = now()
            WHERE id = ANY(${body.ids}::uuid[])
              AND status IN ('failed', 'awaiting_retry')
            RETURNING id`
        : await db`
            UPDATE deliveries
            SET status = 'pending'::delivery_status,
                cycle = cycle + 1,
                attempt_count = 0,
                next_attempt_at = now(),
                claimed_at = NULL,
                lease_expires_at = NULL,
                updated_at = now()
            WHERE (${body.event_id ?? null}::uuid IS NULL OR event_id = ${body.event_id ?? null})
              AND (${body.destination_id ?? null}::uuid IS NULL OR destination_id = ${body.destination_id ?? null})
              AND status = ANY(${statuses}::delivery_status[])
            RETURNING id`;

    return { replayed: rows.length };
  });

  app.post("/api/deliveries/:id/replay", async (req, reply) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id);
    const rows = await db`
      UPDATE deliveries
      SET status = 'pending'::delivery_status,
          cycle = cycle + 1,
          attempt_count = 0,
          next_attempt_at = now(),
          claimed_at = NULL,
          lease_expires_at = NULL,
          updated_at = now()
      WHERE id = ${id} AND status IN ('failed', 'awaiting_retry')
      RETURNING id`;
    if (rows.length === 0) {
      return reply.status(409).send({
        error:
          "Delivery is not eligible for replay — only failed or awaiting-retry deliveries can be replayed.",
      });
    }
    return { replayed: 1 };
  });
}
