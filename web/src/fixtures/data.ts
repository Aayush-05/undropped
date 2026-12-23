import type {
  Attempt,
  Delivery,
  IncidentStatus,
  Simulator,
  WebhookEvent,
} from "./types";

/*
 * FIXTURE DATA — sample content for design review only, labeled as such on
 * every screen. One coherent timeline; destination stats, incident counts
 * and overview totals are all DERIVED from these events (see derive.ts),
 * never hardcoded side-by-side with them.
 *
 * The story, all times relative to page load:
 *
 *   alert-relay    failing for 39m — older deliveries exhausted (need
 *                  replay), the newest three are still retrying
 *   orders-service intermittent 504s since 14m — one delivery recovered
 *                  automatically, one is still retrying, none exhausted
 *   analytics      brief outage ~3h ago, fully recovered (resolved
 *                  incident); currently healthy, one delivery in flight
 */

const NOW = Date.now();

function ago(seconds: number): string {
  return new Date(NOW - seconds * 1000).toISOString();
}

/** Demo retry backoff: 2s, 4s, 8s, 16s, 32s (6 attempts, ~92s to exhaust). */
const BACKOFF = [2, 4, 8, 16, 32];

function attemptTimes(receivedAgo: number): number[] {
  const times: number[] = [];
  let t = receivedAgo;
  for (let i = 0; i < 6; i++) {
    times.push(t);
    t += BACKOFF[i] ?? 32;
  }
  return times;
}

function exhaustedAttempts(receivedAgo: number, code = 503, detail = "Service unavailable"): Attempt[] {
  return attemptTimes(receivedAgo).map((t, i) => ({
    id: `atmpt_x${i}${Math.round(t)}`,
    attemptNumber: i + 1,
    startedAt: ago(t),
    statusCode: code,
    latencyMs: 340 + (i % 3) * 9,
    outcome: "retryable" as const,
    detail,
  }));
}

function dlv(
  suffix: string,
  destinationId: string,
  destinationName: string,
  status: Delivery["status"],
  attempts: Attempt[],
  extra: Partial<Delivery> = {},
): Delivery {
  const last = attempts[attempts.length - 1];
  return {
    id: `dlv_${suffix}`,
    destinationId,
    destinationName,
    status,
    attemptCount: attempts.length,
    maxAttempts: 6,
    lastStatusCode: last?.statusCode ?? null,
    lastError:
      last && last.outcome !== "success"
        ? last.detail ?? "Request failed"
        : undefined,
    attempts,
    ...extra,
  };
}

function ok(suffix: string, id: string, name: string, at: number, ms = 90): Delivery {
  return dlv(suffix, id, name, "delivered", [
    {
      id: `atmpt_${suffix}_1`,
      attemptNumber: 1,
      startedAt: ago(at),
      statusCode: 200,
      latencyMs: ms,
      outcome: "success",
    },
  ]);
}

const ORDERS = { id: "dest_orders", name: "orders-service" } as const;
const ANALYTICS = { id: "dest_analytics", name: "analytics-ingest" } as const;
const ALERTS = { id: "dest_alerts", name: "alert-relay" } as const;

function stripeish(
  type: string,
  amount: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: `evt_${type.replace(/\./g, "_")}_example`,
    object: "event",
    api_version: "2026-11-20",
    created: Math.floor(NOW / 1000) - 600,
    type,
    data: { object: { id: "pi_3Qexample", amount, currency: "inr", status: "succeeded", ...extra } },
  };
}

/** A deliberately large payload (~120 KB) to exercise payload rendering. */
const largePayload = {
  ...stripeish("payment_intent.succeeded", 1284000, { id: "pi_3Qlarge" }),
  data: {
    object: {
      id: "pi_3Qlarge",
      amount: 1284000,
      currency: "inr",
      status: "succeeded",
      line_items: Array.from({ length: 1180 }, (_, i) => ({
        sku: `SKU-2026-${String(i).padStart(5, "0")}`,
        quantity: (i % 7) + 1,
        unit_amount: ((i * 37) % 900) * 100 + 100,
        description: `Item ${i} of the fixture batch`,
        metadata: { batch: "fixture", idx: i },
      })),
    },
  },
};

/* Two events from a resolved analytics outage ~3h ago. */
const resolvedWindow = [
  {
    id: "evt_2Xv10Kq4d",
    type: "product.updated",
    source: "shopify",
    endpoint: "shopify-prod",
    receivedAt: ago(3 * 3600),
    payloadBytes: 2040,
    payload: stripeish("product.updated", 0),
    headers: { "content-type": "application/json", "x-shopify-topic": "products/update" },
    deliveries: [
      ok("3h_a", ORDERS.id, ORDERS.name, 3 * 3600, 84),
      dlv(
        "3h_b",
        ANALYTICS.id,
        ANALYTICS.name,
        "delivered",
        attemptTimes(3 * 3600).slice(0, 5).map((t, i) => ({
          id: `atmpt_3hb_${i}`,
          attemptNumber: i + 1,
          startedAt: ago(t),
          statusCode: 503,
          latencyMs: 350 + i,
          outcome: "retryable" as const,
          detail: "Service unavailable",
        })),
      ),
      ok("3h_c", ALERTS.id, ALERTS.name, 3 * 3600, 118),
    ],
  },
  {
    id: "evt_2Xv33Fm8s",
    type: "order.created",
    source: "shopify",
    endpoint: "shopify-prod",
    receivedAt: ago(3 * 3600 - 300),
    payloadBytes: 2310,
    payload: stripeish("order.created", 12900),
    headers: { "content-type": "application/json", "x-shopify-topic": "orders/create" },
    deliveries: [
      ok("3h_d", ORDERS.id, ORDERS.name, 3 * 3600 - 300, 91),
      dlv(
        "3h_e",
        ANALYTICS.id,
        ANALYTICS.name,
        "delivered",
        attemptTimes(3 * 3600 - 300)
          .slice(0, 4)
          .map((t, i) => ({
            id: `atmpt_3he_${i}`,
            attemptNumber: i + 1,
            startedAt: ago(t),
            statusCode: i === 3 ? 200 : 503,
            latencyMs: i === 3 ? 96 : 355 + i,
            outcome: i === 3 ? ("success" as const) : ("retryable" as const),
            detail: i === 3 ? undefined : "Service unavailable",
          })),
      ),
      ok("3h_f", ALERTS.id, ALERTS.name, 3 * 3600 - 300, 124),
    ],
  },
];

export const FIXTURE_EVENTS: WebhookEvent[] = ([
  // newest first
  {
    id: "evt_2YQb16Jq8f",
    type: "checkout.session.completed",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(20),
    payloadBytes: 1830,
    payload: stripeish("checkout.session.completed", 32000),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=0a55…" },
    deliveries: [
      ok("a1", ORDERS.id, ORDERS.name, 20, 91),
      ok("a2", ANALYTICS.id, ANALYTICS.name, 20, 134),
      dlv("a3", ALERTS.id, ALERTS.name, "awaiting_retry", [
        {
          id: "atmpt_a3_1",
          attemptNumber: 1,
          startedAt: ago(20),
          statusCode: 503,
          latencyMs: 360,
          outcome: "retryable",
          detail: "Service unavailable",
        },
      ], {
        nextAttemptAt: ago(-2),
        lastError: "503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQc40Mz2j",
    type: "payment_intent.payment_failed",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(40),
    payloadBytes: 1710,
    payload: stripeish("payment_intent.payment_failed", 15000),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=9d31…" },
    deliveries: [
      // orders-service wobble: 4 failures, next attempt ~20s out
      dlv("b1", ORDERS.id, ORDERS.name, "awaiting_retry", attemptTimes(40).slice(0, 4).map((t, i) => ({
        id: `atmpt_b1_${i}`,
        attemptNumber: i + 1,
        startedAt: ago(t),
        statusCode: 504,
        latencyMs: 980 - i * 4,
        outcome: "retryable" as const,
        detail: "Gateway timeout",
      })), {
        nextAttemptAt: ago(-20),
        lastError: "504 Gateway timeout",
      }),
      ok("b2", ANALYTICS.id, ANALYTICS.name, 40, 121),
      dlv("b3", ALERTS.id, ALERTS.name, "awaiting_retry", [
        {
          id: "atmpt_b3_1",
          attemptNumber: 1,
          startedAt: ago(40),
          statusCode: 503,
          latencyMs: 357,
          outcome: "retryable",
          detail: "Service unavailable",
        },
      ], {
        nextAttemptAt: ago(-4),
        lastError: "503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQd97Vb5k",
    type: "refund.created",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(90),
    payloadBytes: 1640,
    payload: stripeish("refund.created", 25000),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=1b77…" },
    deliveries: [
      ok("c1", ORDERS.id, ORDERS.name, 90, 84),
      ok("c2", ANALYTICS.id, ANALYTICS.name, 90, 121),
      dlv("c3", ALERTS.id, ALERTS.name, "awaiting_retry", [
        {
          id: "atmpt_c3_1",
          attemptNumber: 1,
          startedAt: ago(90),
          statusCode: 503,
          latencyMs: 363,
          outcome: "retryable",
          detail: "Service unavailable",
        },
        {
          id: "atmpt_c3_2",
          attemptNumber: 2,
          startedAt: ago(86),
          statusCode: 503,
          latencyMs: 352,
          outcome: "retryable",
          detail: "Service unavailable",
        },
      ], {
        nextAttemptAt: ago(-6),
        lastError: "503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQe51Rt9q",
    type: "charge.succeeded",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(4 * 60),
    payloadBytes: 1985,
    payload: stripeish("charge.succeeded", 72000),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=6e10…" },
    deliveries: [
      ok("d1", ORDERS.id, ORDERS.name, 4 * 60, 97),
      dlv("d2", ANALYTICS.id, ANALYTICS.name, "in_flight", [
        {
          id: "atmpt_d2_1",
          attemptNumber: 1,
          startedAt: ago(0),
          statusCode: null,
          latencyMs: null,
          outcome: "success",
        },
      ], { lastError: undefined }),
      dlv("d3", ALERTS.id, ALERTS.name, "failed", exhaustedAttempts(4 * 60), {
        lastError: "Retries exhausted — 503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQf88Dk1s",
    type: "invoice.paid",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(9 * 60),
    payloadBytes: 2010,
    payload: stripeish("invoice.paid", 99900),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=52fd…" },
    deliveries: [
      ok("e1", ORDERS.id, ORDERS.name, 9 * 60, 93),
      ok("e2", ANALYTICS.id, ANALYTICS.name, 9 * 60, 165),
      dlv("e3", ALERTS.id, ALERTS.name, "failed", exhaustedAttempts(9 * 60), {
        lastError: "Retries exhausted — 503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQg04Hn3w",
    type: "payment_intent.succeeded",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(14 * 60),
    payloadBytes: 124928,
    payload: largePayload,
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=c31e…" },
    deliveries: [
      // orders-service blip: two failures, recovered automatically on attempt 3
      dlv("f1", ORDERS.id, ORDERS.name, "delivered", [
        {
          id: "atmpt_f1_1",
          attemptNumber: 1,
          startedAt: ago(14 * 60),
          statusCode: 504,
          latencyMs: 980,
          outcome: "retryable",
          detail: "Gateway timeout",
        },
        {
          id: "atmpt_f1_2",
          attemptNumber: 2,
          startedAt: ago(14 * 60 - 4),
          statusCode: 504,
          latencyMs: 952,
          outcome: "retryable",
          detail: "Gateway timeout",
        },
        {
          id: "atmpt_f1_3",
          attemptNumber: 3,
          startedAt: ago(13 * 60 - 48),
          statusCode: 200,
          latencyMs: 109,
          outcome: "success",
        },
      ]),
      ok("f2", ANALYTICS.id, ANALYTICS.name, 14 * 60, 458),
      dlv("f3", ALERTS.id, ALERTS.name, "failed", exhaustedAttempts(14 * 60), {
        lastError: "Retries exhausted — 503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQh11Np6t",
    type: "customer.created",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(16 * 60),
    payloadBytes: 1750,
    payload: stripeish("customer.created", 0, { id: "cus_Nff" }),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=71ac…" },
    deliveries: [
      ok("g1", ORDERS.id, ORDERS.name, 16 * 60, 79),
      ok("g2", ANALYTICS.id, ANALYTICS.name, 16 * 60, 126),
      dlv("g3", ALERTS.id, ALERTS.name, "failed", exhaustedAttempts(16 * 60), {
        lastError: "Retries exhausted — 503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQj12Bq7c",
    type: "order.updated",
    source: "shopify",
    endpoint: "shopify-prod",
    receivedAt: ago(31 * 60),
    payloadBytes: 2205,
    payload: stripeish("order.updated", 15400),
    headers: {
      "content-type": "application/json",
      "x-shopify-topic": "orders/updated",
      "x-shopify-shop-domain": "demo-store.myshopify.com",
    },
    deliveries: [
      ok("h1", ORDERS.id, ORDERS.name, 31 * 60, 81),
      ok("h2", ANALYTICS.id, ANALYTICS.name, 31 * 60, 118),
      dlv("h3", ALERTS.id, ALERTS.name, "failed", exhaustedAttempts(31 * 60), {
        lastError: "Retries exhausted — 503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQk79Fp2v",
    type: "payment_intent.succeeded",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(39 * 60),
    payloadBytes: 2890,
    payload: stripeish("payment_intent.succeeded", 240000),
    headers: { "content-type": "application/json", "stripe-signature": "t=176…,v1=9f2b…" },
    deliveries: [
      ok("i1", ORDERS.id, ORDERS.name, 39 * 60, 92),
      ok("i2", ANALYTICS.id, ANALYTICS.name, 39 * 60, 130),
      dlv("i3", ALERTS.id, ALERTS.name, "failed", exhaustedAttempts(39 * 60), {
        lastError: "Retries exhausted — 503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQk81Xm4z",
    type: "checkout.completed",
    source: "shopify",
    endpoint: "shopify-prod",
    receivedAt: ago(45 * 60),
    payloadBytes: 3140,
    payload: stripeish("checkout.completed", 89900),
    headers: {
      "content-type": "application/json",
      "x-shopify-topic": "checkouts/create",
      "x-shopify-shop-domain": "demo-store.myshopify.com",
      "x-shopify-hmac-sha256": "ZmI4N…",
      "user-agent": "Shopify",
    },
    deliveries: [
      ok("j1", ORDERS.id, ORDERS.name, 45 * 60, 88),
      ok("j2", ANALYTICS.id, ANALYTICS.name, 45 * 60, 143),
      ok("j3", ALERTS.id, ALERTS.name, 45 * 60, 121),
    ],
  },
  ...resolvedWindow,
] as WebhookEvent[]).sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));

/** Incident episode definitions — counts are derived from FIXTURE_EVENTS. */
export const INCIDENT_DEFS: Array<{
  id: string;
  destinationId: string;
  destinationName: string;
  status: IncidentStatus;
  openedAt: string;
  closedAt?: string;
}> = [
  {
    id: "inc_a1",
    destinationId: "dest_alerts",
    destinationName: "alert-relay",
    status: "needs_intervention",
    openedAt: ago(39 * 60),
  },
  {
    id: "inc_b2",
    destinationId: "dest_orders",
    destinationName: "orders-service",
    status: "recovering",
    openedAt: ago(14 * 60),
  },
  {
    id: "inc_c3",
    destinationId: "dest_analytics",
    destinationName: "analytics-ingest",
    status: "resolved",
    openedAt: ago(3 * 3600 + 60),
    closedAt: ago(3 * 3600 - 150),
  },
];

export const BASE_DESTINATIONS = [
  {
    id: "dest_orders",
    name: "orders-service",
    url: "https://ops.internal/orders/webhook",
    eventFilter: null,
    timeoutMs: 5000,
    concurrency: 5,
    paused: false,
  },
  {
    id: "dest_analytics",
    name: "analytics-ingest",
    url: "https://metrics.internal/collect/webhook",
    eventFilter: null,
    timeoutMs: 5000,
    concurrency: 5,
    paused: false,
  },
  {
    id: "dest_alerts",
    name: "alert-relay",
    url: "https://alerts.internal/hooks/undropped",
    eventFilter: "payment_intent.,charge.,refund.",
    timeoutMs: 5000,
    concurrency: 5,
    paused: false,
  },
] as const;

export const FIXTURE_SIMULATORS: Simulator[] = [
  {
    id: "sim_ok",
    name: "sim-ok",
    url: "https://undropped.demo/simulators/sim-ok",
    description: "Returns 200 immediately.",
    mode: "ok",
    recovered: true,
  },
  {
    id: "sim_fail",
    name: "sim-fail",
    url: "https://undropped.demo/simulators/sim-fail",
    description: "Returns 500 on every request until switched to Recovered.",
    mode: "failing",
    recovered: false,
  },
  {
    id: "sim_slow",
    name: "sim-slow",
    url: "https://undropped.demo/simulators/sim-slow",
    description: "Responds after 8s — longer than the 5s delivery timeout.",
    mode: "slow",
    recovered: true,
  },
];
