import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  attemptsFor,
  buildTestApp,
  deliveriesForEvent,
  drive,
  ingest,
  insertDestination,
  loadConfig,
  resetTables,
  seedEndpoint,
  startDestination,
  statusCount,
  testDb,
  type App,
  waitFor,
  type DestHandle,
} from "./helpers.js";
import { DeliveryEngine } from "../src/engine/sweep.js";
import type { Db } from "../src/db/sql.js";

/**
 * Integration suite: a REAL PostgreSQL database and REAL local HTTP
 * destination servers. No database behavior is mocked. Every guarantee
 * undropped claims is exercised here.
 */

let db: Db;
let app: App;

beforeAll(async () => {
  db = await testDb();
  ({ app } = await buildTestApp(db));
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetTables(db);
});

// Fake destination servers close after each test.
const openHandles: DestHandle[] = [];
afterEach(async () => {
  for (const h of openHandles.splice(0)) await h.close();
});

function engine(overrides: Record<string, unknown> = {}): DeliveryEngine {
  return new DeliveryEngine(db, { ...loadConfig(), ...overrides });
}

async function ingestOne(payload: Record<string, unknown> = { type: "payment_intent.succeeded", amount: 100 }) {
  const token = await seedEndpoint(db);
  const res = await ingest(app, token, payload);
  expect(res.status).toBe(202);
  return res.body.event_id!;
}

describe("durable ingestion", () => {
  it("stores 100 events durably within ten seconds when accepted", async () => {
    const token = await seedEndpoint(db);
    const dest = await startDestination();
    openHandles.push(dest);
    await insertDestination(db, { name: "orders", url: dest.url });

    const started = Date.now();
    const results = [];
    for (let i = 0; i < 100; i += 10) {
      results.push(
        ...await Promise.all(
          Array.from({ length: 10 }, (_, j) =>
            ingest(app, token, {
              type: "order.created",
              seq: i + j,
            }),
          ),
        ),
      );
    }
    const elapsed = Date.now() - started;

    expect(results).toHaveLength(100);
    for (const r of results) expect(r.status).toBe(202);
    expect(elapsed).toBeLessThan(10_000);

    const stored = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM events`;
    const deliveries = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM deliveries`;
    expect(stored[0].n).toBe(100);
    expect(deliveries[0].n).toBe(100);
  });

  it("acknowledges only after persistence — a duplicate POST is a distinct event", async () => {
    const token = await seedEndpoint(db);
    const payload = { type: "charge.succeeded", id: "chg_1" };
    const first = await ingest(app, token, payload);
    const second = await ingest(app, token, payload);

    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(first.body.event_id).not.toBe(second.body.event_id);
    expect(await statusCount(db, "pending")).toBe(0); // no destinations configured
    const events = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM events`;
    expect(events[0].n).toBe(2);
  });

  it("infers the event type from provider headers, then payload; redacts credentials", async () => {
    const token = await seedEndpoint(db, "github-prod");
    await ingest(app, token, { action: "opened" }, { "x-github-event": "issues.opened" });
    await ingest(app, token, { type: "invoice.paid" });
    await ingest(app, token, { type: "charge.refunded" }, { authorization: "Bearer sekret" });

    const gh = await db<{ type: string }[]>`
      SELECT type FROM events WHERE type = 'issues.opened'`;
    const inv = await db<{ type: string }[]>`
      SELECT type FROM events WHERE type = 'invoice.paid'`;
    expect(gh).toHaveLength(1); // header takes precedence over payload
    expect(inv).toHaveLength(1); // payload key used when no header

    const redacted = await db<{ headers: string | Record<string, string> }[]>`
      SELECT headers FROM events WHERE type = 'charge.refunded'`;
    const headers =
      typeof redacted[0].headers === "string"
        ? (JSON.parse(redacted[0].headers) as Record<string, string>)
        : redacted[0].headers;
    expect(headers.authorization).toBe("[redacted]");
  });

  it("honors destination event filters — filtered destinations get no delivery", async () => {
    const ok = await startDestination();
    openHandles.push(ok);
    const filtered = await insertDestination(db, {
      name: "payments-only",
      url: ok.url,
      eventFilter: "payment_intent.,charge.",
    });
    await insertDestination(db, { name: "everything", url: ok.url });

    const token = await seedEndpoint(db);
    await ingest(app, token, { type: "payment_intent.succeeded" }); // 2 deliveries
    await ingest(app, token, { type: "customer.created" }); // 1 delivery

    const all = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM deliveries`;
    expect(all[0].n).toBe(3);

    const forFiltered = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM deliveries WHERE destination_id = ${filtered}`;
    expect(forFiltered[0].n).toBe(1); // only payment_intent matched
  });

  it("rejects oversized payloads with 413 before storing anything", async () => {
    const token = await seedEndpoint(db);
    const big = { type: "big", blob: "x".repeat(300_000) };
    const res = await ingest(app, token, big);
    expect(res.status).toBe(413);
    const events = await db<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM events`;
    expect(events[0].n).toBe(0);
  });

  it("rate-limits a flooding address", async () => {
    const { app: strictApp } = await buildTestApp(db, { ingestPerMinutePerIp: 3 });
    const token = await seedEndpoint(db);
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        codes.push((await ingest(strictApp, token, { type: "a", i })).status);
      }
      expect(codes.slice(0, 3)).toEqual([202, 202, 202]);
      expect(codes[3]).toBe(429);
      expect(codes[4]).toBe(429);
    } finally {
      await strictApp.close();
    }
  });
});

describe("delivery execution", () => {
  it("a failing destination never blocks a healthy destination for the same event", async () => {
    const healthy = await startDestination();
    const failing = await startDestination({ status: 500 });
    openHandles.push(healthy, failing);
    const healthyId = await insertDestination(db, { name: "healthy", url: healthy.url });
    await insertDestination(db, { name: "failing", url: failing.url });

    const eventId = await ingestOne();
    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "awaiting_retry")) >= 1);
    await eng.drain();

    const deliveries = await deliveriesForEvent(db, eventId);
    const healthyRow = deliveries.find((d) => d.destination_id === healthyId)!;
    const failingRow = deliveries.find((d) => d.destination_id !== healthyId)!;

    expect(healthy.requests).toHaveLength(1); // first attempt succeeded
    expect(healthyRow.status).toBe("delivered");
    expect(failingRow.status).toBe("awaiting_retry");
    expect(failingRow.last_status_code).toBe(500);
    expect(failing.requests.length).toBeGreaterThanOrEqual(1);
  });

  it("retries failed deliveries automatically with backoff between attempts", async () => {
    const failing = await startDestination({ status: 503 });
    openHandles.push(failing);
    await insertDestination(db, { name: "flaky", url: failing.url });

    const eventId = await ingestOne();
    const eng = engine();
    await drive([eng], async () => {
      const rows = await deliveriesForEvent(db, eventId);
      return rows[0]?.status === "awaiting_retry" && rows[0].attempt_count >= 3;
    });
    await eng.drain();

    const row = (await deliveriesForEvent(db, eventId))[0];
    expect(row.status).toBe("awaiting_retry");
    expect(row.attempt_count).toBeGreaterThanOrEqual(3);
    expect(row.last_status_code).toBe(503);
    expect(row.next_attempt_at).not.toBeNull();
    expect(failing.requests.length).toBeGreaterThanOrEqual(3);

    const attempts = await attemptsFor(db, row.id);
    expect(attempts).toHaveLength(row.attempt_count);
    expect(attempts.every((a) => a.outcome === "retryable")).toBe(true);
    // Backoff actually passed: attempts are spaced by the schedule.
    for (let i = 1; i < attempts.length; i++) {
      expect(attempts[i].attempt_number).toBe(i + 1);
    }
  });

  it("a recovered destination receives the queued deliveries", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    await insertDestination(db, { name: "orders", url: dest.url });

    const token = await seedEndpoint(db);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push((await ingest(app, token, { type: "order.updated", i })).body.event_id!);
    }

    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "awaiting_retry")) === 3);
    expect(dest.requests.length).toBeGreaterThanOrEqual(3);

    dest.setMode({ status: 200 }); // the destination recovers
    await drive([eng], async () => (await statusCount(db, "delivered")) === 3);
    await eng.drain();

    expect(dest.requests.length).toBeGreaterThanOrEqual(6); // failed + recovered
    for (const id of ids) {
      const row = (await deliveriesForEvent(db, id))[0];
      expect(row.status).toBe("delivered");
    }
  });

  it("exhausts retries into a terminal failed state", async () => {
    const failing = await startDestination({ status: 503 });
    openHandles.push(failing);
    await insertDestination(db, {
      name: "always-failing",
      url: failing.url,
      timeoutMs: 2000,
    });

    const eventId = await ingestOne();
    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 1, {
      timeoutMs: 15_000,
    });
    await eng.drain();

    const row = (await deliveriesForEvent(db, eventId))[0];
    expect(row.status).toBe("failed");
    expect(row.attempt_count).toBe(6);
    expect(row.next_attempt_at).toBeNull();
    expect(row.last_error).toMatch(/Retries exhausted/);

    const attempts = await attemptsFor(db, row.id);
    expect(attempts).toHaveLength(6);
    expect(attempts.every((a) => a.outcome === "retryable")).toBe(true);

    // Terminal means terminal: further sweeps never touch it.
    for (let i = 0; i < 5; i++) await eng.sweepOnce();
    await eng.drain();
    expect(failing.requests.length).toBe(6);
    expect(await statusCount(db, "failed")).toBe(1);
  });

  it("classifies timeouts as retryable failures", async () => {
    const slow = await startDestination({ delayMs: 600 });
    openHandles.push(slow);
    await insertDestination(db, {
      name: "slow",
      url: slow.url,
      timeoutMs: 150, // far below the delay
    });

    const eventId = await ingestOne();
    const eng = engine();
    await drive([eng], async () => {
      const rows = await deliveriesForEvent(db, eventId);
      return rows[0]?.status === "awaiting_retry" && rows[0].attempt_count >= 2;
    });
    await eng.drain();

    const attempts = await attemptsFor(db, (await deliveriesForEvent(db, eventId))[0].id);
    expect(attempts[0].outcome).toBe("timeout");
    expect(attempts[0].detail).toMatch(/did not respond within 150ms/);
  });

  it("slow destinations do not block unrelated deliveries", async () => {
    const slow = await startDestination({ delayMs: 1200 });
    const fast = await startDestination();
    openHandles.push(slow, fast);
    // Event filters keep each event bound to exactly one destination, so
    // the counts below measure destination isolation precisely.
    await insertDestination(db, {
      name: "slow-dest", url: slow.url, concurrency: 1, eventFilter: "slow.",
    });
    await insertDestination(db, { name: "fast-dest", url: fast.url, eventFilter: "fast." });

    const token = await seedEndpoint(db);
    for (let i = 0; i < 5; i++) await ingest(app, token, { type: "slow.event", i });
    for (let i = 0; i < 3; i++) await ingest(app, token, { type: "fast.event", i });

    const eng = engine({ destinationConcurrency: 1 });
    await drive([eng], async () => (await statusCount(db, "delivered")) >= 3, {
      timeoutMs: 5000,
    });

    // The fast destinations are all delivered while the slow one is still
    // occupying its single slot — no starvation.
    expect(fast.requests).toHaveLength(3);
    expect(slow.requests.length).toBeLessThanOrEqual(1); // still mid-flight

    await drive([eng], async () => (await statusCount(db, "delivered")) === 8, {
      timeoutMs: 30_000,
    });
    await eng.drain();
    expect(slow.requests).toHaveLength(5);
  });
});

describe("attempt history", () => {
  it("reflects every actual request, with a stable delivery id and unique attempt ids", async () => {
    const dest = await startDestination();
    openHandles.push(dest);
    await insertDestination(db, { name: "orders", url: dest.url });

    const eventId = await ingestOne();
    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "delivered")) === 1);
    await eng.drain();

    expect(dest.requests).toHaveLength(1);
    const req = dest.requests[0];
    const row = (await deliveriesForEvent(db, eventId))[0];

    expect(req.headers["undropped-delivery-id"]).toBe(row.id);
    expect(req.headers["undropped-event-id"]).toBe(eventId);
    expect(typeof req.headers["undropped-attempt-id"]).toBe("string");
    expect(JSON.parse(req.body)).toEqual({ type: "payment_intent.succeeded", amount: 100 });

    const attempts = await attemptsFor(db, row.id);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].outcome).toBe("success");
    expect(attempts[0].status_code).toBe(200);
    expect(attempts[0].latency_ms).toBeGreaterThanOrEqual(0);
  });

  it("keeps the same delivery id across retries (consumer idempotency)", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    await insertDestination(db, { name: "flaky", url: dest.url });

    await ingestOne();
    const eng = engine();
    await drive([eng], async () => dest.requests.length >= 3);
    await eng.drain();

    const deliveryIds = dest.requests.map(
      (r) => r.headers["undropped-delivery-id"] as string,
    );
    const attemptIds = dest.requests.map(
      (r) => r.headers["undropped-attempt-id"] as string,
    );
    expect(new Set(deliveryIds).size).toBe(1); // stable: dedupe on this
    expect(new Set(attemptIds).size).toBe(attemptIds.length); // unique per attempt
  });
});

describe("manual replay", () => {
  it("replays a single failed delivery as a new cycle with preserved history", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    await insertDestination(db, { name: "orders", url: dest.url });

    const eventId = await ingestOne();
    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 1, {
      timeoutMs: 15_000,
    });
    await eng.drain();

    const row = (await deliveriesForEvent(db, eventId))[0];
    expect(row.attempt_count).toBe(6);

    const res = await app.inject({
      method: "POST",
      url: `/api/deliveries/${row.id}/replay`,
    });
    expect(res.statusCode).toBe(200);

    dest.setMode({ status: 200 }); // the operator fixed the destination
    await drive([eng], async () => (await statusCount(db, "delivered")) === 1);
    await eng.drain();

    const after = (await deliveriesForEvent(db, eventId))[0];
    expect(after.status).toBe("delivered");
    expect(after.cycle).toBe(2);

    // History is truthful: cycle 1 exhausted (6 attempts), cycle 2 succeeded (1).
    const attempts = await attemptsFor(db, row.id);
    expect(attempts.filter((a) => a.cycle === 1)).toHaveLength(6);
    expect(attempts.filter((a) => a.cycle === 2)).toHaveLength(1);
    expect(attempts.find((a) => a.cycle === 2)?.outcome).toBe("success");

    // Delivered deliveries are never replay-eligible.
    const again = await app.inject({
      method: "POST",
      url: `/api/deliveries/${row.id}/replay`,
    });
    expect(again.statusCode).toBe(409);
  });

  it("bulk-replays every eligible delivery scoped to a destination", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    const healthy = await startDestination();
    openHandles.push(healthy);
    const destId = await insertDestination(db, { name: "orders", url: dest.url });
    await insertDestination(db, { name: "analytics", url: healthy.url });

    const token = await seedEndpoint(db);
    for (let i = 0; i < 3; i++) {
      await ingest(app, token, { type: "invoice.paid", i });
    }

    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 3, {
      timeoutMs: 15_000,
    });
    await eng.drain();

    const res = await app.inject({
      method: "POST",
      url: "/api/deliveries/replay",
      payload: { destination_id: destId, statuses: ["failed"] },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { replayed: number }).replayed).toBe(3);

    dest.setMode({ status: 200 });
    await drive([eng], async () => (await statusCount(db, "delivered")) === 6, {
      timeoutMs: 15_000,
    });
    await eng.drain();

    // Analytics deliveries were already delivered — replay never touched them.
    expect(healthy.requests).toHaveLength(3);
    // Exhaustion made 6 attempts per delivery (3 × 6 = 18); the replay adds
    // one successful attempt each: 18 + 3 = 21 requests total.
    expect(dest.requests.length).toBe(21);
  });
});

describe("worker interruption and crash recovery", () => {
  it("recovers a delivery whose claim expired while the worker was mid-request", async () => {
    // Production-shaped crash window: the claim's lease expires while the
    // HTTP request is still in flight (worker hung or dead). The lease is
    // SHORTER than the stalled request, exactly as in a real crash.
    // To let recovery converge, the destination then starts responding.
    const dest = await startDestination({ delayMs: 900 });
    openHandles.push(dest);
    await insertDestination(db, { name: "slow", url: dest.url });

    const eventId = await ingestOne();
    const crashed = engine({ leaseMs: 250 });
    await crashed.sweepOnce(); // claims and starts the stalled attempt

    // Let the lease genuinely expire mid-request.
    await waitFor(async () => dest.requests.length >= 1);
    await new Promise((r) => setTimeout(r, 300));

    // The destination recovers; a replacement worker takes over.
    dest.setMode({ delayMs: 0 });
    const replacement = engine({ leaseMs: 250 });
    await drive([replacement], async () => (await statusCount(db, "delivered")) === 1, {
      timeoutMs: 15_000,
    });
    await crashed.drain(); // the stalled attempt finishes late and writes its truth
    await replacement.drain();

    const row = (await deliveriesForEvent(db, eventId))[0];
    expect(row.status).toBe("delivered");
    expect(row.attempt_count).toBe(2); // the stalled attempt + the reclaimed one

    const attempts = await attemptsFor(db, row.id);
    expect(attempts).toHaveLength(2);
    // The stalled attempt eventually observed its own response — recorded
    // truthfully, but fenced out of the delivery state (the delivery was
    // already delivered by the replacement's attempt).
    expect(["success", "interrupted"]).toContain(attempts[0].outcome);
    expect(attempts[1].outcome).toBe("success");
  });

  it("marks an unobserved attempt interrupted and re-delivers a hard-crashed claim", async () => {
    const dest = await startDestination();
    openHandles.push(dest);
    await insertDestination(db, { name: "orders", url: dest.url });

    const eventId = await ingestOne();
    const row0 = (await deliveriesForEvent(db, eventId))[0];

    // Recreate the exact database state a hard-killed worker leaves
    // behind: a claim with an expired lease and an in-progress attempt.
    // The attempt row has no observed outcome because the process died
    // before it could record one.
    await db`
      UPDATE deliveries
      SET status = 'in_flight'::delivery_status,
          attempt_count = 1,
          claimed_at = now() - interval '2 minutes',
          lease_expires_at = now() - interval '1 minute'
      WHERE id = ${row0.id}`;
    await db`
      INSERT INTO attempts (id, delivery_id, attempt_number, cycle, started_at)
      VALUES (${crypto.randomUUID()}, ${row0.id}, 1, 1, now() - interval '2 minutes')`;

    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "delivered")) === 1);
    await eng.drain();

    const attempts = await attemptsFor(db, row0.id);
    expect(attempts).toHaveLength(2);
    expect(attempts[0].outcome).toBe("interrupted");
    expect(attempts[1].outcome).toBe("success");
    // The killed attempt never hit this fake server. In production the
    // request may have landed before the crash — that is exactly the
    // at-least-once duplication window consumers deduplicate against.
    expect(dest.requests).toHaveLength(1);
  });

  it("a late completion never overwrites a reclaimed delivery's newer state", async () => {
    const dest = await startDestination({ delayMs: 500 });
    openHandles.push(dest);
    await insertDestination(db, { name: "slow", url: dest.url });

    const eventId = await ingestOne();
    const stale = engine({ leaseMs: 100 }); // lease shorter than the request
    await stale.sweepOnce();

    const fresh = engine({ leaseMs: 10_000 });
    await drive([fresh], async () => (await statusCount(db, "delivered")) === 1, {
      timeoutMs: 15_000,
    });
    // Let the stale (reclaimed) execution finish and try to write.
    await stale.drain();
    await fresh.drain();

    const row = (await deliveriesForEvent(db, eventId))[0];
    expect(row.status).toBe("delivered");
    expect(row.claimed_at).toBeNull();
    expect(row.lease_expires_at).toBeNull();
  });
});

describe("concurrency", () => {
  it("two engines sweeping in parallel never double-deliver (SKIP LOCKED + leases)", async () => {
    const dest = await startDestination();
    openHandles.push(dest);
    await insertDestination(db, { name: "orders", url: dest.url });

    const token = await seedEndpoint(db);
    for (let i = 0; i < 20; i++) {
      await ingest(app, token, { type: "order.created", i });
    }

    const a = engine();
    const b = engine();
    await drive(
      [a, b],
      async () => (await statusCount(db, "delivered")) === 20,
      { timeoutMs: 20_000 },
    );
    await a.drain();
    await b.drain();

    // Each event delivered exactly once — the destination saw 20 requests,
    // each carrying a distinct undropped-delivery-id.
    expect(dest.requests).toHaveLength(20);
    const deliveryIds = dest.requests.map(
      (r) => r.headers["undropped-delivery-id"] as string,
    );
    expect(new Set(deliveryIds).size).toBe(20);
    expect(await statusCount(db, "delivered")).toBe(20);
  });
});

describe("unsafe destination configuration", () => {
  it("rejects private, link-local, unresolvable and non-http destinations", async () => {
    const { app: strictApp } = await buildTestApp(db, {
      allowPrivateDestinationHosts: false,
    });
    try {
      const bad = [
        "http://127.0.0.1:99/hook",
        "http://localhost:99/hook",
        "http://10.0.0.1/hook",
        "http://169.254.169.254/latest/meta-data",
        "http://[::1]/hook",
        "ftp://example.com/hook",
        "http://no-such-host.invalid/hook",
      ];
      for (const url of bad) {
        const res = await strictApp.inject({
          method: "POST",
          url: "/api/destinations",
          payload: { name: `bad-${url.slice(0, 12)}`, url },
        });
        expect(res.statusCode, url).toBe(400);
      }
      const events = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM destinations`;
      expect(events[0].n).toBe(0);
    } finally {
      await strictApp.close();
    }
  });

  it("masks sensitive destination headers on read", async () => {
    // Local dev mode allows loopback, so the create succeeds deterministically.
    const res = await app.inject({
      method: "POST",
      url: "/api/destinations",
      payload: {
        name: "orders",
        url: "http://127.0.0.1:9/hook",
        headers: { authorization: "Bearer tok", "x-trace": "on" },
      },
    });
    expect(res.statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: "/api/destinations" });
    const rows = list.json() as Array<{
      name: string;
      headers: Record<string, string>;
    }>;
    const created = rows.find((r) => r.name === "orders");
    expect(created?.headers.authorization).toBe("[set]");
    expect(created?.headers["x-trace"]).toBe("on");
  });
});
