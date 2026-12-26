import { beforeEach, it, expect, vi } from "vitest";
import { createServer } from "node:http";
import {
  testDb,
  resetTables,
  buildTestApp,
  insertDestination,
  ingestOne,
  loadConfig,
  startDestination,
  DeliveryEngine,
  drive,
} from "./helpers.js";
import { ensurePlayground } from "../src/http/seed.js";
import { makeSweepPublisher, earliestDueMs } from "../src/http/sweepTrigger.js";
import { deliver } from "../src/engine/deliver.js";
const db = await testDb();
beforeEach(async () => {
  await resetTables(db);
});

it("sends an absolute timestamp and separates distinct deadlines", async () => {
  const post = vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toContain("publish");
    expect(options.method).toBe("POST");
    return new Response("ok");
  });
  vi.stubGlobal("fetch", post);
  try {
    const publisher = makeSweepPublisher({
      ...loadConfig(),
      sweepTrigger: "qstash",
      qstashToken: "test",
      sweepCallbackUrl: "https://example.org/sweep",
    })!;
    const due = Date.now() + 4100;
    await publisher.scheduleNext(due);
    await publisher.scheduleNext(due + 3000);
    const headers = post.mock.calls.map((c) => new Headers(c[1].headers));
    expect(headers[0].get("upstash-not-before")).toBe(
      String(Math.ceil(due / 1000)),
    );
    expect(headers[0].get("upstash-deduplication-id")).not.toBe(
      headers[1].get("upstash-deduplication-id"),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("resolves early socket disconnects instead of leaking a worker slot", async () => {
  const srv = createServer((req) => req.socket.destroy());
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const address = srv.address();
    if (typeof address === "string" || !address)
      throw Error("HTTP bind failed");
    const result = await deliver({
      url: "http://127.0.0.1:" + address.port,
      customHeaders: {},
      payload: {},
      eventId: "event",
      deliveryId: "delivery",
      attemptNumber: 1,
      attemptId: "attempt",
      responseCapBytes: 4096,
      timeoutMs: 200,
      allowPrivate: true,
    });
    expect(result.outcome).toBe("network_error");
  } finally {
    srv.close();
  }
}, 2500);

it("excludes unmatched events from success and scopes delivery filters to one receiver", async () => {
  const { app } = await buildTestApp(db);
  await ingestOne(app, db);
  expect(
    (await app.inject("/api/events?status=delivered")).json(),
  ).toHaveLength(0);
  expect(
    (await app.inject("/api/events?status=unmatched")).json(),
  ).toHaveLength(1);
  const id = await insertDestination(db, {
    name: "one",
    url: "http://localhost:1111",
  });
  await insertDestination(db, { name: "two", url: "http://localhost:2222" });
  await ingestOne(app, db, { type: "sample", order: "ORD-998" });
  await db`UPDATE deliveries SET status=CASE WHEN destination_id=${id} THEN 'delivered'::delivery_status ELSE 'failed'::delivery_status END`;
  expect(
    (await app.inject("/api/events?status=failed&destination_id=" + id)).json(),
  ).toHaveLength(0);
  expect((await app.inject("/api/events?q=ORD-998")).json()).toHaveLength(1);
  await app.close();
});
it("sends selected refunds, isolates sandbox jobs and pages equal timestamps without gaps", async () => {
  const { app, cfg } = await buildTestApp(db);
  await ensurePlayground(db, cfg);
  await insertDestination(db, {
    name: "external",
    url: "https://example.org/",
  });
  const type = "playground.refund.created";
  const sent = await app.inject({
    method: "POST",
    url: "/api/playground/send",
    payload: { type, count: 100 },
  });
  const { batchId, eventIds, deliveries } = sent.json();
  expect(deliveries).toBe(300);
  let cursor = "";
  const ids: string[] = [];
  do {
    const page = (
      await app.inject(
        "/api/events?paged=1&batch=" +
          batchId +
          "&limit=30" +
          (cursor ? "&cursor=" + cursor : ""),
      )
    ).json();
    for (const e of page.items) {
      expect(e.type).toBe(type);
      ids.push(e.id);
    }
    cursor = page.next;
  } while (cursor && ids.length < 110);
  expect(ids.sort()).toEqual(eventIds.sort());
  await db`UPDATE destinations SET paused=true`;
  expect(await earliestDueMs(db)).toBeNull();
  const wake = vi.fn().mockResolvedValue(true);
  app.sweepPublisher = {
    publishNow: wake,
    scheduleNext: wake,
    ensureSchedule: wake,
  };
  const [dest] = await db`SELECT id FROM destinations WHERE name='sim-ok'`;
  await app.inject({
    method: "PATCH",
    url: "/api/destinations/" + dest.id,
    payload: { paused: false },
  });
  expect(wake).toHaveBeenCalledOnce();
  expect(await earliestDueMs(db)).toBeTypeOf("number");
  await app.close();
});
it("prevents adding arbitrary destinations to the shared demo", async () => {
  const { app } = await buildTestApp(db, { demoAccessCode: "test" });
  const result = await app.inject({
    method: "POST",
    url: "/api/destinations",
    headers: { "x-demo-code": "test" },
    payload: { name: "outside", url: "https://example.org" },
  });
  expect(result.statusCode).toBe(400);
  await app.close();
});
it("gives a healthy app a slot behind a larger slow backlog", async () => {
  const { app, cfg } = await buildTestApp(db);
  const slow = await startDestination({ delayMs: 800 }),
    fast = await startDestination();
  try {
    await insertDestination(db, {
      name: "slow",
      url: slow.url,
      concurrency: 1,
      eventFilter: "slow.",
    });
    await insertDestination(db, {
      name: "fast",
      url: fast.url,
      eventFilter: "fast.",
    });
    for (let i = 0; i < 14; i++)
      await ingestOne(app, db, { type: "slow.test" });
    await ingestOne(app, db, { type: "fast.test" });
    const engine = new DeliveryEngine(db, cfg);
    await drive([engine], () => fast.requests.length === 1, { timeoutMs: 600 });
    expect(slow.requests.length).toBeLessThanOrEqual(1);
    await engine.drain();
  } finally {
    await fast.close();
    await slow.close();
    await app.close();
  }
});

it("recovers an unmatched event once after a route is added", async () => {
  const { app } = await buildTestApp(db);
  const id = await ingestOne(app, db);
  const route = () =>
    app.inject({ method: "POST", url: "/api/events/" + id + "/route" });
  expect((await route()).statusCode).toBe(409);
  await insertDestination(db, { name: "orders", url: "http://localhost:1111" });
  const pair = await Promise.all([route(), route()]);
  expect(pair.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(await db`select id from deliveries where event_id=${id}`).toHaveLength(
    1,
  );
  expect(
    (await app.inject("/api/events?status=unmatched")).json(),
  ).toHaveLength(0);
  await app.close();
});
