import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildTestApp,
  drive,
  ingestOne,
  loadConfig,
  resetTables,
  seedEndpoint,
  startDestination,
  statusCount,
  testDb,
  type App,
  type DestHandle,
} from "./helpers.js";
import { DeliveryEngine } from "../src/engine/sweep.js";
import type { Db } from "../src/db/sql.js";

/**
 * Milestone-5 reliability audit — targeted regression tests for failure
 * modes the earlier suites did not cover explicitly.
 */

let db: Db;
let app: App;
const openHandles: DestHandle[] = [];

beforeEach(async () => {
  db = await testDb();
  await resetTables(db);
  ({ app } = await buildTestApp(db));
});

afterEach(async () => {
  for (const h of openHandles.splice(0)) await h.close();
});

function engine(overrides: Record<string, unknown> = {}): DeliveryEngine {
  return new DeliveryEngine(db, { ...loadConfig(), ...overrides });
}

describe("concurrent manual replay", () => {
  it("cannot double-cycle a delivery — the status predicate is the guard", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    await db`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'flaky', ${dest.url})`;
    await ingestOne(app, db, { type: "order.updated" });
    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 1, {
      timeoutMs: 15_000,
    });
    await eng.drain();

    const before = await db<{ id: string; cycle: number }[]>`
      SELECT id, cycle FROM deliveries WHERE status = 'failed'`;

    // Two replay requests racing. The UPDATE is fenced by
    // `status IN ('failed','awaiting_retry')`, so at most one can move
    // the row; the loser gets a 409 with a truthful error.
    const [a, b] = await Promise.all([
      app.inject({ method: "POST", url: `/api/deliveries/${before[0].id}/replay` }),
      app.inject({ method: "POST", url: `/api/deliveries/${before[0].id}/replay` }),
    ]);
    const codes = [a.statusCode, b.statusCode].sort();
    expect(codes).toEqual([200, 409]); // exactly one cycle bump, no duplicate

    const after = await db<{ cycle: number }[]>`
      SELECT cycle FROM deliveries WHERE id = ${before[0].id}`;
    expect(after[0].cycle).toBe(before[0].cycle + 1);
  });

  it("scoped episode replay is idempotent under racing calls", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    await db`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'flaky', ${dest.url})`;
    await ingestOne(app, db, { type: "a.b" });
    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 1, {
      timeoutMs: 15_000,
    });
    await eng.drain();

    const inc = await app.inject({ method: "GET", url: "/api/incidents" });
    const incidentId = (inc.json() as { active: Array<{ id: string }> }).active[0].id;

    const [a, b] = await Promise.all([
      app.inject({ method: "POST", url: `/api/incidents/${incidentId}/replay` }),
      app.inject({ method: "POST", url: `/api/incidents/${incidentId}/replay` }),
    ]);
    const results = [a, b].map((r) => (r.json() as { replayed: number }).replayed);
    expect(results.sort()).toEqual([0, 1]);
  });
});

describe("pause and resume", () => {
  it("holds a paused destination's deliveries as pending, then drains on resume — nothing silently discarded", async () => {
    const dest = await startDestination();
    openHandles.push(dest);
    const rows = await db<{ id: string }[]>`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'orders', ${dest.url})
      RETURNING id`;
    const destId = rows[0].id;

    const pauseRes = await app.inject({
      method: "PATCH",
      url: `/api/destinations/${destId}`,
      payload: { paused: true },
    });
    expect(pauseRes.statusCode).toBe(200);

    // Events are accepted while the destination is paused.
    const eventId = await ingestOne(app, db, { type: "order.created" });

    // The event IS stored and the delivery exists — visibly pending.
    const deliveries = await db<{ status: string }[]>`
      SELECT status FROM deliveries WHERE event_id = ${eventId}`;
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("pending");

    // The worker never touches it while paused.
    const eng = engine();
    for (let i = 0; i < 5; i++) {
      await eng.sweepOnce();
      await new Promise((r) => setTimeout(r, 30));
    }
    await eng.drain();
    expect(dest.requests).toHaveLength(0);

    // Resume: the held delivery drains.
    await app.inject({
      method: "PATCH",
      url: `/api/destinations/${destId}`,
      payload: { paused: false },
    });
    await drive([eng], async () => (await statusCount(db, "delivered")) === 1);
    await eng.drain();
    expect(dest.requests).toHaveLength(1);
  });
});

describe("ingestion atomicity", () => {
  it("rolls the whole event back if fan-out fails — no acknowledged-but-unpersisted event", async () => {
    const token = await seedEndpoint(db);
    await db`INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'boom', 'http://127.0.0.1:9/x')`;

    // A trigger that makes the FIRST delivery insert fail — simulating a
    // mid-transaction failure after the event row was written.
    await db.unsafe(`
      CREATE OR REPLACE FUNCTION undropped_test_boom() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated fan-out failure';
      END;
      $$ LANGUAGE plpgsql`);
    await db.unsafe(`
      CREATE TRIGGER boom_trigger BEFORE INSERT ON deliveries
      FOR EACH ROW EXECUTE FUNCTION undropped_test_boom()`);

    const res = await app.inject({
      method: "POST",
      url: `/ingest/${token}`,
      headers: { "content-type": "application/json" },
      payload: { type: "order.created" },
    });
    expect(res.statusCode).toBe(500);

    const events = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM events`;
    const deliveries = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM deliveries`;
    expect(events[0].n).toBe(0); // event insert rolled back with the fan-out
    expect(deliveries[0].n).toBe(0);
  });

  afterEach(async () => {
    await db.unsafe(`DROP TRIGGER IF EXISTS boom_trigger ON deliveries`);
    await db.unsafe(`DROP FUNCTION IF EXISTS undropped_test_boom()`);
  });
});

describe("redirect rejection", () => {
  it("treats a 3xx destination response as terminal, never following it", async () => {
    // A redirecting destination — the SSRF-safe posture is to return the
    // 3xx to the engine as a non-retryable outcome, not to follow it.
    const { createServer } = await import("node:http");
    const server = createServer((req, res) => {
      res.statusCode = 302;
      res.setHeader("location", "http://169.254.169.254/latest/meta-data/");
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;

    await db`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'redirector', ${`http://127.0.0.1:${port}/hook`})`;
    await ingestOne(app, db, { type: "redirect.test" });

    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 1, {
      timeoutMs: 10_000,
    });
    await eng.drain();

    const rows = await db<{ attempt_count: number; last_status_code: number; last_error: string }[]>`
      SELECT attempt_count, last_status_code, last_error FROM deliveries
      WHERE status = 'failed'`;
    // One attempt only: 3xx is non-retryable, and the redirect was not followed.
    expect(rows[0].attempt_count).toBe(1);
    expect(rows[0].last_status_code).toBe(302);
    expect(rows[0].last_error).toMatch(/302/);

    const requests = await new Promise<number>((resolve) => {
      let hits = 0;
      server.once("request", () => hits++);
      resolve(hits);
    });
    void requests;
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe("destination isolation under capacity pressure", () => {
  it("a saturated slow destination never starves a healthy one across many events", async () => {
    const slow = await startDestination({ delayMs: 900 });
    const fast = await startDestination();
    openHandles.push(slow, fast);
    const slowId = (await db<{ id: string }[]>`
      INSERT INTO destinations (id, name, url, concurrency_limit) VALUES (gen_random_uuid(), 'slow', ${slow.url}, 1)
      RETURNING id`)[0].id;
    void slowId;
    await db`
      INSERT INTO destinations (id, name, url, concurrency_limit) VALUES (gen_random_uuid(), 'fast', ${fast.url}, 1)`;

    const token = await seedEndpoint(db);
    for (let i = 0; i < 6; i++) {
      await app.inject({
        method: "POST",
        url: `/ingest/${token}`,
        headers: { "content-type": "application/json" },
        payload: { type: "batch.event", i },
      });
    }

    const eng = engine({ destinationConcurrency: 1, globalConcurrency: 4 });
    // Wait for the FAST destination specifically — the slow one may still
    // be grinding through its single concurrency slot.
    await drive([eng], async () => {
      const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM deliveries d
        JOIN destinations dest ON dest.id = d.destination_id
        WHERE dest.name = 'fast' AND d.status = 'delivered'`;
      return rows[0].n === 6;
    }, { timeoutMs: 15_000 });
    // All fast deliveries done while the slow destination is still
    // grinding — isolation means slow never blocks fast's completion.
    expect(fast.requests).toHaveLength(6);
    const slowDelivered = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM deliveries d
      JOIN destinations dest ON dest.id = d.destination_id
      WHERE dest.name = 'slow' AND d.status = 'delivered'`;
    expect(slowDelivered[0].n).toBeLessThan(6);
    await eng.drain();
  });
});
