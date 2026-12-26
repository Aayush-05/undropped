import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildListeningApp,
  buildTestApp,
  drive,
  ingestOne,
  loadConfig,
  resetTables,
  seedEndpoint,
  startDestination,
  statusCount,
  testDb,
  waitFor,
  type App,
  type DestHandle,
} from "./helpers.js";
import { DeliveryEngine } from "../src/engine/sweep.js";
import { ensurePlayground } from "../src/http/seed.js";
import type { Db } from "../src/db/sql.js";

let db: Db;
let app: App;
const openHandles: DestHandle[] = [];

beforeEach(async () => {
  db = await testDb();
  await resetTables(db);
  ({ app } = await buildTestApp(db, { incidentQuietMs: 400 }));
});

afterEach(async () => {
  for (const h of openHandles.splice(0)) await h.close();
});

function engine(overrides: Record<string, unknown> = {}): DeliveryEngine {
  return new DeliveryEngine(db, {
    ...loadConfig(),
    incidentQuietMs: 400,
    ...overrides,
  });
}

interface IncidentApi {
  id: string;
  destinationId: string;
  destinationName: string;
  status: "recovering" | "needs_intervention" | "resolved";
  openedAt: string;
  closedAt?: string;
  counts: {
    events: number;
    deliveries: number;
    delivered: number;
    awaitingRetry: number;
    failed: number;
  };
}

async function incidents(): Promise<IncidentApi[]> {
  const res = await app.inject({ method: "GET", url: "/api/incidents" });
  const body = res.json() as { active: IncidentApi[]; resolved: IncidentApi[] };
  return [...body.active, ...body.resolved];
}

async function overview(): Promise<{
  incidents: IncidentApi[];
  totals: {
    events: number;
    deliveries: number;
    delivered: number;
    failed: number;
    awaiting: number;
  };
  destinations: Array<{
    name: string;
    health: string;
    counts24h: { delivered: number; failed: number };
  }>;
}> {
  const res = await app.inject({ method: "GET", url: "/api/overview" });
  return res.json();
}

describe("incident episodes", () => {
  it("opens an episode on the first failure and tracks recovery counts", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    await db`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'orders', ${dest.url})`;

    await ingestOne(app, db, { type: "payment_intent.succeeded", amount: 1 });
    const eng = engine();
    await drive([eng], async () => (await incidents()).length === 1);

    const open = (await incidents())[0];
    expect(open.status).toBe("recovering");
    expect(open.destinationName).toBe("orders");
    expect(open.counts.events).toBe(1);
    expect(open.counts.deliveries).toBe(1);
    expect(open.counts.delivered).toBe(0);
    expect(open.counts.awaitingRetry).toBe(1);
    expect(open.counts.failed).toBe(0);
  });

  it("escalates to needs_intervention on exhaustion, then replays scoped to the episode", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    const healthy = await startDestination();
    openHandles.push(healthy);
    const destRow = await db<{ id: string }[]>`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'flaky', ${dest.url})
      RETURNING id`;
    await db`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'healthy', ${healthy.url})`;
    void destRow;
    const token = await seedEndpoint(db);
    const eventIds: string[] = [];
    for (let i = 0; i < 2; i++) {
      const res = await app.inject({
        method: "POST",
        url: `/ingest/${token}`,
        headers: { "content-type": "application/json" },
        payload: { type: "order.updated", i },
      });
      eventIds.push((res.json() as { event_id: string }).event_id);
    }

    const eng = engine();
    await drive([eng], async () => (await statusCount(db, "failed")) === 2, {
      timeoutMs: 15_000,
    });

    const open = (await incidents()).find(
      (i) => i.destinationName === "flaky",
    )!;
    expect(open.status).toBe("needs_intervention");
    expect(open.counts.failed).toBe(2);

    // Healthy destination delivered — never blocked, never replayed.
    expect(healthy.requests).toHaveLength(2);

    // The destination recovers; replay the episode's failed deliveries.
    dest.setMode({ status: 200 });
    const res = await app.inject({
      method: "POST",
      url: `/api/incidents/${open.id}/replay`,
    });
    expect((res.json() as { replayed: number }).replayed).toBe(2);

    await drive([eng], async () => (await statusCount(db, "delivered")) === 4, {
      timeoutMs: 15_000,
    });
    // Replay never re-sent the healthy destination's deliveries.
    expect(healthy.requests).toHaveLength(2);
    expect(dest.requests.length).toBe(14); // 2 events × 6 attempts + 2 replays

    // Quiet passes with nothing unfinished → the episode resolves.
    await drive(
      [eng],
      async () => {
        const list = await incidents();
        return list.some((i) => i.id === open.id && i.status === "resolved");
      },
      { timeoutMs: 15_000 },
    );

    const resolved = (await incidents()).find((i) => i.id === open.id)!;
    expect(resolved.closedAt).toBeTruthy();
    expect(resolved.counts.delivered).toBe(2);
    expect(resolved.counts.failed).toBe(0);
  });

  it("never merges destinations or separate episodes", async () => {
    const a = await startDestination({ status: 500 });
    const b = await startDestination({ status: 500 });
    openHandles.push(a, b);
    await db`INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'dest-a', ${a.url})`;
    await db`INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'dest-b', ${b.url})`;

    await ingestOne(app, db, { type: "t.one" });
    const eng = engine();
    await drive([eng], async () => (await incidents()).length === 2);

    // dest-a recovers; its episode resolves while dest-b is still failing.
    a.setMode({ status: 200 });
    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM incidents WHERE status = 'resolved'`;
        return rows[0].n === 1;
      },
      { timeoutMs: 15_000 },
    );

    const list = await incidents();
    const aIncident = list.find((i) => i.destinationName === "dest-a")!;
    const bIncident = list.find((i) => i.destinationName === "dest-b")!;
    expect(aIncident.status).toBe("resolved");
    expect(bIncident.status).toBe("recovering");

    // dest-a fails AGAIN after resolution: a NEW episode, not a reopen.
    a.setMode({ status: 500 });
    await ingestOne(app, db, { type: "t.two" });
    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM incidents WHERE destination_id = ${aIncident.destinationId}`;
        return rows[0].n === 2;
      },
      { timeoutMs: 15_000 },
    );
    const after = await incidents();
    const aEpisodes = after.filter((i) => i.destinationName === "dest-a");
    expect(aEpisodes).toHaveLength(2);
    expect(aEpisodes[0].id).not.toBe(aEpisodes[1].id);
  });

  it("overview, incidents and destination counts reconcile", async () => {
    const dest = await startDestination({ status: 500 });
    openHandles.push(dest);
    const healthy = await startDestination();
    openHandles.push(healthy);
    await db`INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'flaky', ${dest.url})`;
    await db`INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'healthy', ${healthy.url})`;

    await ingestOne(app, db, { type: "order.created" });
    const eng = engine();
    await drive(
      [eng],
      async () => (await statusCount(db, "awaiting_retry")) === 1,
    );

    const ov = await overview();
    const flaky = ov.destinations.find((d) => d.name === "flaky")!;
    const healthyRow = ov.destinations.find((d) => d.name === "healthy")!;

    expect(healthyRow.health).toBe("healthy");
    expect(healthyRow.counts24h.delivered).toBe(1);
    expect(flaky.health).toBe("degraded");
    expect(flaky.counts24h.awaitingRetry + flaky.counts24h.failed).toBe(1);

    // Cross-screen accounting: totals equal the sum of per-destination counts.
    const byDest = ov.destinations.reduce(
      (acc, d) => {
        acc.delivered += d.counts24h.delivered;
        acc.failed += d.counts24h.failed;
        return acc;
      },
      { delivered: 0, failed: 0 },
    );
    expect(ov.totals.delivered).toBe(byDest.delivered);
    expect(ov.totals.failed).toBe(byDest.failed);
    expect(ov.totals.deliveries).toBe(2);
    expect(ov.incidents[0].counts.deliveries).toBe(1);
  });
});

describe("playground", () => {
  let listen: Awaited<ReturnType<typeof buildListeningApp>>;

  beforeEach(async () => {
    listen = await buildListeningApp(db, { incidentQuietMs: 400 });
  });
  afterEach(async () => {
    await listen.close();
  });

  it("runs a full lifecycle through the real pipeline", async () => {
    const { app: lapp, cfg } = listen;
    await ensurePlayground(db, cfg);

    // Make the slow simulator fast enough for the test window.
    await db`UPDATE simulators SET delay_ms = 300 WHERE name = 'sim-slow'`;
    await db`
      UPDATE destinations SET timeout_ms = 150 WHERE name IN ('sim-slow', 'sim-fail', 'sim-ok')`;

    const send = await lapp.inject({
      method: "POST",
      url: "/api/playground/send",
      payload: { count: 5 },
    });
    expect(send.statusCode).toBe(200);
    const body = send.json() as { sent: number; deliveries: number };
    expect(body.sent).toBe(5);
    expect(body.deliveries).toBe(15); // 3 simulators × 5 events

    // All events durably stored; sim-ok delivered by the real engine.
    const eng = engine();
    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
        WHERE dest.name = 'sim-ok' AND d.status = 'delivered'`;
        return rows[0].n === 5;
      },
      { timeoutMs: 15_000 },
    );

    // sim-fail is failing: its deliveries back off and the incident opens.
    await drive([eng], async () => (await incidents()).length === 1);
    const failIncident = (await incidents()).find(
      (i) => i.destinationName === "sim-fail",
    )!;
    expect(failIncident.status).toBe("recovering");
    expect(failIncident.counts.awaitingRetry).toBe(5);

    // Recovery through REAL backend state: flip the mode via the API.
    const modeRes = await lapp.inject({
      method: "POST",
      url: "/api/simulators/sim-fail/mode",
      payload: { recovered: true },
    });
    expect(modeRes.statusCode).toBe(200);

    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
        WHERE dest.name = 'sim-fail' AND d.status = 'delivered'`;
        return rows[0].n === 5;
      },
      { timeoutMs: 20_000 },
    );

    // sim-slow times out (150ms timeout vs 300ms delay) and retries.
    // Wait for the in-flight timeouts to actually elapse.
    let slowTimeouts = 0;
    await waitFor(
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM attempts a
        JOIN deliveries d ON d.id = a.delivery_id
        JOIN destinations dest ON dest.id = d.destination_id
        WHERE dest.name = 'sim-slow' AND a.outcome = 'timeout'`;
        slowTimeouts = rows[0].n;
        return slowTimeouts >= 1;
      },
      { timeoutMs: 15_000 },
    );
    expect(slowTimeouts).toBeGreaterThanOrEqual(1);

    await eng.drain();
  }, 60_000);

  it("accepts a 100-event burst through the same durable path", async () => {
    await ensurePlayground(db, listen.cfg);
    // Pause the two failure-mode simulators — under the M5 pause
    // semantics their deliveries are still created (held pending, never
    // claimed while paused), which is exactly what this test asserts.
    await db`UPDATE destinations SET paused = true WHERE name IN ('sim-fail', 'sim-slow')`;

    const started = Date.now();
    const res = await listen.app.inject({
      method: "POST",
      url: "/api/playground/send",
      payload: { count: 100 },
    });
    const elapsed = Date.now() - started;
    expect(res.statusCode).toBe(200);
    expect((res.json() as { sent: number }).sent).toBe(100);
    expect(elapsed).toBeLessThan(10_000);

    const events = await db<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM events`;
    const deliveries = await db<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM deliveries`;
    const held = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM deliveries d
      JOIN destinations dest ON dest.id = d.destination_id
      WHERE dest.name IN ('sim-fail', 'sim-slow') AND d.status = 'pending'`;
    expect(events[0].n).toBe(100);
    expect(deliveries[0].n).toBe(300); // every destination got its rows
    expect(held[0].n).toBe(200); // paused ones held, not discarded
  });

  it("seeds simulator destinations that the engine can actually deliver to", async () => {
    await ensurePlayground(db, listen.cfg);
    const eng = engine();
    await listen.app.inject({
      method: "POST",
      url: "/api/playground/send",
      payload: { count: 1 },
    });
    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM deliveries d JOIN destinations dest ON dest.id = d.destination_id
        WHERE dest.name = 'sim-ok' AND d.status = 'delivered'`;
        return rows[0].n === 1;
      },
      { timeoutMs: 10_000 },
    );
    await eng.drain();
  });

  it("keeps playground traffic isolated to playground event types", async () => {
    await ensurePlayground(db, listen.cfg);
    await listen.app.inject({
      method: "POST",
      url: "/api/playground/send",
      payload: { count: 1 },
    });

    // A non-playground event fans out to a real destination but NOT to
    // the simulators (their event filter is 'playground.').
    await db`
      INSERT INTO destinations (id, name, url) VALUES (gen_random_uuid(), 'real', 'http://127.0.0.1:1/x')`;
    const token = await seedEndpoint(db);
    await listen.app.inject({
      method: "POST",
      url: `/ingest/${token}`,
      headers: { "content-type": "application/json" },
      payload: { type: "order.created" },
    });

    const simDeliveriesForPlayground = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM deliveries d
      JOIN destinations dest ON dest.id = d.destination_id
      JOIN events e ON e.id = d.event_id
      WHERE dest.name LIKE 'sim-%' AND e.type LIKE 'playground.%'`;
    const simDeliveriesForReal = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM deliveries d
      JOIN destinations dest ON dest.id = d.destination_id
      JOIN events e ON e.id = d.event_id
      WHERE dest.name LIKE 'sim-%' AND e.type = 'order.created'`;

    expect(simDeliveriesForPlayground[0].n).toBe(3);
    expect(simDeliveriesForReal[0].n).toBe(0);
  });

  it("holds needs_intervention until failed deliveries are replayed, then resolves", async () => {
    await ensurePlayground(db, listen.cfg);
    const eng = engine();
    await listen.app.inject({
      method: "POST",
      url: "/api/playground/send",
      payload: { count: 1 },
    });
    // sim-fail exhausts its retry budget (the fast test schedule makes
    // this seconds, not minutes). sim-slow is still mid-retry.
    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM deliveries d
        JOIN destinations dest ON dest.id = d.destination_id
        WHERE dest.name = 'sim-fail' AND d.status = 'failed'`;
        return rows[0].n >= 1;
      },
      { timeoutMs: 30_000 },
    );

    // Terminal failures keep the episode open even after the quiet period.
    const inc = (await incidents()).find(
      (i) => i.destinationName === "sim-fail",
    )!;
    expect(inc.status).toBe("needs_intervention");

    // Complete the intervention: recover both simulators and replay.
    await listen.app.inject({
      method: "POST",
      url: "/api/simulators/sim-fail/mode",
      payload: { recovered: true },
    });
    await listen.app.inject({
      method: "POST",
      url: "/api/simulators/sim-slow/mode",
      payload: { mode: "ok" },
    });
    const replayRes = await listen.app.inject({
      method: "POST",
      url: `/api/incidents/${inc.id}/replay`,
    });
    expect(
      (replayRes.json() as { replayed: number }).replayed,
    ).toBeGreaterThanOrEqual(1);

    await drive(
      [eng],
      async () => {
        const rows = await db<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM incidents WHERE status = 'resolved'`;
        return rows[0].n > 0;
      },
      { timeoutMs: 30_000 },
    );
    await eng.drain();

    const resolved = (await incidents()).find((i) => i.id === inc.id);
    expect(resolved?.status).toBe("resolved");
    expect(resolved?.counts.delivered).toBeGreaterThanOrEqual(1);
  }, 90_000);
});
