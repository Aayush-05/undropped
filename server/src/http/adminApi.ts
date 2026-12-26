import { wakeWorker } from "./sweepTrigger.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";
import {
  assertSafeDestinationUrl,
  UnsafeDestinationError,
} from "../engine/ssrf.js";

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
    statuses: z
      .array(z.enum(["failed", "awaiting_retry"]))
      .nonempty()
      .optional(),
  })
  .refine(
    (v) =>
      v.ids !== undefined ||
      v.event_id !== undefined ||
      v.destination_id !== undefined,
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
  if (typeof value === "string")
    return JSON.parse(value) as Record<string, string>;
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

  // Event listing/detail and the destinations list live in uiApi.ts.

  app.post("/api/destinations", async (req, reply) => {
    const parsed = CreateDestination.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid destination configuration.",
        details: parsed.error.flatten(),
      });
    }
    const body = parsed.data;
    if (body.concurrency_limit > cfg.destinationConcurrency)
      return reply
        .status(400)
        .send({ error: "Exceeds the per-app worker limit." });

    if (
      cfg.demoAccessCode &&
      (!["sim-ok", "sim-fail", "sim-slow"].some(
        (name) => body.url === cfg.publicBaseUrl + "/simulators/" + name,
      ) ||
        Object.keys(body.headers).length)
    ) {
      return reply
        .status(400)
        .send({ error: "Choose a built-in receiver for this demo." });
    }
    if (
      (
        await db`SELECT 1 FROM destinations WHERE name=${body.name.toLowerCase()}`
      ).length
    )
      return reply
        .status(409)
        .send({
          error: "This name is taken. Choose another destination name.",
        });
    try {
      await assertSafeDestinationUrl(
        body.url,
        cfg.allowPrivateDestinationHosts,
      );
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
              ${JSON.stringify(body.headers)}::text::jsonb)`;
    const created = await db<
      DestinationRow[]
    >`SELECT * FROM destinations WHERE id = ${id}`;
    const row = created[0];
    return reply
      .status(201)
      .send({ ...row, headers: maskHeaders(parseJsonbHeaders(row.headers)) });
  });

  // Event listing/detail and all UI-shaped routes live in uiApi.ts.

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
              AND status = ANY(${statuses}::delivery_status[])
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

    if (rows.length) await wakeWorker(app);
    return { replayed: rows.length };
  });

  app.post("/api/deliveries/:id/replay", async (req, reply) => {
    const id = z
      .string()
      .uuid()
      .parse((req.params as { id: string }).id);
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
    await wakeWorker(app);
    return { replayed: 1 };
  });
}
