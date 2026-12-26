/**
 * Integration-test helpers.
 *
 * Env defaults are set at import time, before any loadConfig() call.
 * Tests run against a real PostgreSQL instance and REAL local HTTP
 * destination servers — no database mocks anywhere in this suite.
 */

// Never inherit the application URL. These tests truncate their database.
const url = new URL(
  process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/undropped_test",
);
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  !/^\/undropped_test(?:_[a-z0-9_]+)?$/.test(url.pathname) ||
  url.search
) {
  throw new Error("Use an isolated localhost undropped_test database.");
}
process.env.DATABASE_URL = url.href;
// Tests deliver to local servers; the private-host allowance is the
// documented local-dev mode. SSRF guard behavior is separately tested
// with it disabled (ssrf.test.ts).
process.env.ALLOW_PRIVATE_DESTINATION_HOSTS ??= "true";
// Fast backoff so exhaustion is observable in ~1s instead of ~62s.
process.env.RETRY_SCHEDULE ??= "0.05,0.1,0.15,0.2,0.25";
process.env.MAX_ATTEMPTS ??= "6";
process.env.GLOBAL_CONCURRENCY ??= "10";
process.env.DESTINATION_CONCURRENCY ??= "5";
process.env.LEASE_MS ??= "90000";
process.env.DESTINATION_TIMEOUT_MS ??= "5000";
process.env.BODY_LIMIT_BYTES ??= "262144";
process.env.INGEST_PER_MINUTE_PER_IP ??= "1000";
process.env.LOG_LEVEL ??= "error";

import { createServer, type Server } from "node:http";
import { expect } from "vitest";
import postgres from "postgres";
import { loadConfig, type Config } from "../src/config.js";
import { createDb, truncateAll, type Db } from "../src/db/sql.js";
import { runMigrations } from "../src/db/migrate.js";
import { buildApp } from "../src/http/app.js";
import { DeliveryEngine } from "../src/engine/sweep.js";
import { uuidv7 } from "../src/db/ids.js";

export { loadConfig, truncateAll, DeliveryEngine };

const TEST_URL = process.env.DATABASE_URL;

let dbSingleton: Db | null = null;

/** Bootstraps the test database once per run and returns a live client. */
export async function testDb(): Promise<Db> {
  if (dbSingleton) return dbSingleton;
  const admin = postgres(new URL("/postgres", TEST_URL).href, { max: 1 });
  try {
    await admin`CREATE DATABASE ${admin(url.pathname.slice(1))}`;
  } catch {
    // Already exists.
  }
  await admin.end();
  await runMigrations(TEST_URL);
  dbSingleton = createDb(TEST_URL);
  return dbSingleton;
}

export type App = Awaited<ReturnType<typeof buildApp>>;

export async function buildTestApp(db: Db, overrides: Partial<Config> = {}) {
  const cfg = { ...loadConfig(), ...overrides };
  const app = await buildApp(db, cfg);
  return { app, cfg };
}

/** A genuinely listening app — needed when the engine must POST back to
 *  the server's own simulator routes through real HTTP. Binds dual-stack
 *  so `localhost` works through the custom validated lookup path. */
export async function buildListeningApp(
  db: Db,
  overrides: Partial<Config> = {},
) {
  const { app, cfg } = await buildTestApp(db, overrides);
  const port = await new Promise<number>((resolve) => {
    app.server.listen(0, "::", () => {
      resolve((app.server.address() as { port: number }).port);
    });
  });
  cfg.publicBaseUrl = `http://localhost:${port}`;
  return {
    app,
    cfg,
    port,
    async close() {
      await app.close();
    },
  };
}

export async function ingestOne(
  app: App,
  db: Db,
  payload: Record<string, unknown> = {
    type: "payment_intent.succeeded",
    amount: 100,
  },
): Promise<string> {
  const token = await seedEndpoint(db);
  const res = await ingest(app, token, payload);
  expect(res.status).toBe(202);
  return res.body.event_id!;
}

export async function seedEndpoint(
  db: Db,
  name = "stripe-prod",
): Promise<string> {
  const id = uuidv7();
  const token = `ep_test_${id}`;
  await db`
    INSERT INTO ingest_endpoints (id, token, name)
    VALUES (${id}, ${token}, ${name})`;
  return token;
}

export async function insertDestination(
  db: Db,
  opts: {
    name: string;
    url: string;
    eventFilter?: string | null;
    timeoutMs?: number;
    concurrency?: number;
  },
): Promise<string> {
  const id = uuidv7();
  await db`
    INSERT INTO destinations (id, name, url, event_filter, timeout_ms, concurrency_limit)
    VALUES (${id}, ${opts.name}, ${opts.url},
            ${opts.eventFilter ?? null}, ${opts.timeoutMs ?? 5000},
            ${opts.concurrency ?? 5})`;
  return id;
}

export async function ingest(
  app: App,
  token: string,
  payload: unknown,
  headers: Record<string, string> = {},
): Promise<{
  status: number;
  body: { event_id?: string; deliveries?: number; error?: string };
}> {
  const res = await app.inject({
    method: "POST",
    url: `/ingest/${token}`,
    headers: { "content-type": "application/json", ...headers },
    payload: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
  return {
    status: res.statusCode,
    body: res.json() as {
      event_id?: string;
      deliveries?: number;
      error?: string;
    },
  };
}

export interface DestHandle {
  url: string;
  requests: Array<{
    headers: Record<string, string | string[] | undefined>;
    body: string;
    at: number;
  }>;
  setMode(mode: { status?: number; delayMs?: number }): void;
  close(): Promise<void>;
}

/** A real local HTTP destination with controllable failure modes. */
export async function startDestination(
  initial: { status?: number; delayMs?: number } = {},
): Promise<DestHandle> {
  const state = {
    status: initial.status ?? 200,
    delayMs: initial.delayMs ?? 0,
  };
  const requests: DestHandle["requests"] = [];

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      requests.push({
        headers: { ...req.headers },
        body: Buffer.concat(chunks).toString("utf8"),
        at: Date.now(),
      });
      const respond = () => {
        res.statusCode = state.status;
        res.end(
          state.status >= 400
            ? '{"error":"simulated failure"}'
            : '{"received":true}',
        );
      };
      if (state.delayMs > 0) setTimeout(respond, state.delayMs);
      else respond();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    setMode(mode) {
      if (mode.status !== undefined) state.status = mode.status;
      if (mode.delayMs !== undefined) state.delayMs = mode.delayMs;
    },
    close() {
      // Destroy lingering sockets first: a test may leave an in-flight
      // request that close() alone would wait on forever.
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sweep until cond() returns a truthy value (or throw on timeout). */
export async function drive(
  engines: DeliveryEngine[],
  cond: () => Promise<unknown> | unknown,
  opts: { timeoutMs?: number } = {},
): Promise<void> {
  const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) {
      throw new Error(
        "drive() timed out waiting for the engine to make progress",
      );
    }
    for (const e of engines) {
      await e.sweepOnce();
    }
    await sleep(15);
  }
}

/** Time must actually pass for backoff/lease tests — poll, don't fake it. */
export async function waitFor(
  cond: () => Promise<unknown> | unknown,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
  while (!(await cond())) {
    if (Date.now() > deadline) {
      throw new Error("waitFor() timed out");
    }
    await sleep(opts.intervalMs ?? 25);
  }
}

export async function deliveriesForEvent(
  db: Db,
  eventId: string,
): Promise<
  Array<{
    id: string;
    destination_id: string;
    status: string;
    attempt_count: number;
    cycle: number;
    next_attempt_at: Date | null;
    last_status_code: number | null;
    last_error: string | null;
    max_attempts: number;
    claimed_at: Date | null;
    lease_expires_at: Date | null;
    delivered_at: Date | null;
  }>
> {
  return db`
    SELECT id, destination_id, status, attempt_count, cycle, next_attempt_at,
           last_status_code, last_error, max_attempts,
           claimed_at, lease_expires_at, delivered_at
    FROM deliveries WHERE event_id = ${eventId}`;
}

export async function attemptsFor(
  db: Db,
  deliveryId: string,
): Promise<
  Array<{
    attempt_number: number;
    cycle: number;
    outcome: string;
    status_code: number | null;
    latency_ms: number | null;
    detail: string | null;
  }>
> {
  return db`
    SELECT attempt_number, cycle, outcome, status_code, latency_ms, detail
    FROM attempts WHERE delivery_id = ${deliveryId}
    ORDER BY cycle, attempt_number`;
}

export async function statusCount(db: Db, status: string): Promise<number> {
  const rows = await db<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM deliveries WHERE status = ${status}::delivery_status`;
  return rows[0].n;
}

export { truncateAll as resetTables };
