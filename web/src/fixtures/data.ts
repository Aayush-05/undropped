import type {
  Attempt,
  Delivery,
  Destination,
  Incident,
  Simulator,
  WebhookEvent,
} from "./types";

/*
 * FIXTURE DATA — sample content for design review only. Nothing here is
 * real product output, and every screen renders a visible "fixture" label.
 * The incident story told below stays internally consistent:
 *
 *   alert-relay  down for ~38 minutes → needs intervention
 *   orders-service had a 6-minute blip ~14 min ago → recovering automatically
 *   analytics-ingest healthy throughout
 */

const NOW = Date.now();

function ago(seconds: number): string {
  return new Date(NOW - seconds * 1000).toISOString();
}

function attempt(
  n: number,
  startedAgo: number,
  statusCode: number | null,
  outcome: Attempt["outcome"],
  latencyMs: number | null,
  detail?: string,
): Attempt {
  return {
    id: `atmpt_${n}0${n}4x7`,
    attemptNumber: n,
    startedAt: ago(startedAgo),
    statusCode,
    latencyMs,
    outcome,
    detail,
  };
}

function delivery(
  id: string,
  destinationId: string,
  destinationName: string,
  status: Delivery["status"],
  attemptCount: number,
  attempts: Attempt[],
  extra: Partial<Delivery> = {},
): Delivery {
  const last = attempts[attempts.length - 1];
  return {
    id,
    destinationId,
    destinationName,
    status,
    attemptCount,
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
    data: {
      object: {
        id: `pi_3Qexample`,
        amount,
        currency: "inr",
        status: "succeeded",
        ...extra,
      },
    },
  };
}

/* A deliberately large payload (~120 KB) to exercise payload rendering. */
const largePayload = {
  ...stripeish("payment_intent.succeeded", 1284000, { id: "pi_3Qlarge" }),
  data: {
    object: {
      id: "pi_3Qlarge",
      amount: 1284000,
      currency: "inr",
      status: "succeeded",
      // eslint-disable-next-line no-sparse-arrays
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

const EVENTS: WebhookEvent[] = [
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
      delivery("dlv_8Km21", "dest_orders", "orders-service", "delivered", 1, [
        attempt(1, 45 * 60, 200, "success", 88),
      ]),
      delivery("dlv_8Km22", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 45 * 60, 200, "success", 143),
      ]),
      delivery("dlv_8Km23", "dest_alerts", "alert-relay", "delivered", 1, [
        attempt(1, 45 * 60, 200, "success", 121),
      ]),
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
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=9f2b…",
      "user-agent": "Stripe/1.0",
    },
    deliveries: [
      delivery("dlv_8Kj04", "dest_orders", "orders-service", "delivered", 1, [
        attempt(1, 39 * 60, 200, "success", 92),
      ]),
      delivery("dlv_8Kj05", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 39 * 60, 200, "success", 130),
      ]),
      delivery("dlv_8Kj06", "dest_alerts", "alert-relay", "failed", 6, [
        attempt(1, 39 * 60, 502, "retryable", 412, "Bad gateway"),
        attempt(2, 39 * 60 - 4, 502, "retryable", 389, "Bad gateway"),
        attempt(3, 39 * 60 - 12, 502, "retryable", 401, "Bad gateway"),
        attempt(4, 39 * 60 - 28, 502, "retryable", 377, "Bad gateway"),
        attempt(5, 39 * 60 - 60, 503, "retryable", 350, "Service unavailable"),
        attempt(6, 39 * 60 - 92, 503, "retryable", 341, "Service unavailable"),
      ], { lastError: "Retries exhausted — 503 Service unavailable" }),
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
      delivery("dlv_8Kh55", "dest_orders", "orders-service", "delivered", 1, [
        attempt(1, 31 * 60, 200, "success", 81),
      ]),
      delivery("dlv_8Kh56", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 31 * 60, 200, "success", 118),
      ]),
      delivery("dlv_8Kh57", "dest_alerts", "alert-relay", "failed", 6, [
        attempt(1, 31 * 60, 502, "retryable", 405, "Bad gateway"),
        attempt(2, 31 * 60 - 4, 502, "retryable", 388, "Bad gateway"),
        attempt(3, 31 * 60 - 12, 503, "retryable", 360, "Service unavailable"),
        attempt(4, 31 * 60 - 28, 503, "retryable", 352, "Service unavailable"),
        attempt(5, 31 * 60 - 60, 503, "retryable", 348, "Service unavailable"),
        attempt(6, 31 * 60 - 92, 503, "retryable", 355, "Service unavailable"),
      ], { lastError: "Retries exhausted — 503 Service unavailable" }),
    ],
  },
  {
    id: "evt_2YQg04Hn3w",
    type: "customer.created",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(16 * 60),
    payloadBytes: 1750,
    payload: stripeish("customer.created", 0, { id: "cus_Nff" }),
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=71ac…",
    },
    deliveries: [
      delivery("dlv_8Kc88", "dest_orders", "orders-service", "delivered", 1, [
        attempt(1, 16 * 60, 200, "success", 79),
      ]),
      delivery("dlv_8Kc89", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 16 * 60, 200, "success", 126),
      ]),
      delivery("dlv_8Kc90", "dest_alerts", "alert-relay", "failed", 6, [
        attempt(1, 16 * 60, 503, "retryable", 366, "Service unavailable"),
        attempt(2, 16 * 60 - 4, 503, "retryable", 358, "Service unavailable"),
        attempt(3, 16 * 60 - 12, 503, "retryable", 349, "Service unavailable"),
        attempt(4, 16 * 60 - 28, 503, "retryable", 371, "Service unavailable"),
        attempt(5, 16 * 60 - 60, 503, "retryable", 344, "Service unavailable"),
        attempt(6, 16 * 60 - 92, 503, "retryable", 339, "Service unavailable"),
      ], { lastError: "Retries exhausted — 503 Service unavailable" }),
    ],
  },
  {
    id: "evt_2YQf88Dk1s",
    type: "payment_intent.succeeded",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(14 * 60),
    payloadBytes: 124928,
    payload: largePayload,
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=c31e…",
    },
    deliveries: [
      delivery("dlv_8Kb02", "dest_orders", "orders-service", "delivered", 3, [
        attempt(1, 14 * 60, 504, "retryable", 980, "Gateway timeout"),
        attempt(2, 14 * 60 - 20, 504, "retryable", 952, "Gateway timeout"),
        attempt(3, 8 * 60, 200, "success", 109),
      ], { lastStatusCode: 200 }),
      delivery("dlv_8Kb03", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 14 * 60, 200, "success", 458),
      ]),
      delivery("dlv_8Kb04", "dest_alerts", "alert-relay", "failed", 6, [
        attempt(1, 14 * 60, 503, "retryable", 361, "Service unavailable"),
        attempt(2, 14 * 60 - 4, 503, "retryable", 354, "Service unavailable"),
        attempt(3, 14 * 60 - 12, 503, "retryable", 348, "Service unavailable"),
        attempt(4, 14 * 60 - 28, 503, "retryable", 367, "Service unavailable"),
        attempt(5, 14 * 60 - 60, 503, "retryable", 342, "Service unavailable"),
        attempt(6, 14 * 60 - 92, 503, "retryable", 351, "Service unavailable"),
      ], { lastError: "Retries exhausted — 503 Service unavailable" }),
    ],
  },
  {
    id: "evt_2YQe51Rt9q",
    type: "invoice.paid",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(9 * 60),
    payloadBytes: 2010,
    payload: stripeish("invoice.paid", 99900),
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=52fd…",
    },
    deliveries: [
      delivery("dlv_8KZ31", "dest_orders", "orders-service", "awaiting_retry", 2, [
        attempt(1, 9 * 60, 504, "retryable", 976, "Gateway timeout"),
        attempt(2, 9 * 60 - 20, 504, "retryable", 968, "Gateway timeout"),
      ], {
        nextAttemptAt: ago(-12),
        lastError: "504 Gateway timeout",
      }),
      delivery("dlv_8KZ32", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 9 * 60, 200, "success", 165),
      ]),
      delivery("dlv_8KZ33", "dest_alerts", "alert-relay", "failed", 6, [
        attempt(1, 9 * 60, 503, "retryable", 358, "Service unavailable"),
        attempt(2, 9 * 60 - 4, 503, "retryable", 361, "Service unavailable"),
        attempt(3, 9 * 60 - 12, 503, "retryable", 355, "Service unavailable"),
        attempt(4, 9 * 60 - 28, 503, "retryable", 349, "Service unavailable"),
        attempt(5, 9 * 60 - 60, 503, "retryable", 346, "Service unavailable"),
        attempt(6, 9 * 60 - 92, 503, "retryable", 352, "Service unavailable"),
      ], { lastError: "Retries exhausted — 503 Service unavailable" }),
    ],
  },
  {
    id: "evt_2YQd97Vb5k",
    type: "charge.succeeded",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(4 * 60),
    payloadBytes: 1985,
    payload: stripeish("charge.succeeded", 72000),
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=6e10…",
    },
    deliveries: [
      delivery("dlv_8KW17", "dest_orders", "orders-service", "delivered", 2, [
        attempt(1, 4 * 60, 504, "retryable", 1005, "Gateway timeout"),
        attempt(2, 3 * 60, 200, "success", 97),
      ]),
      delivery("dlv_8KW18", "dest_analytics", "analytics-ingest", "in_flight", 1, [
        attempt(1, 0, null, "success", null),
      ], { lastStatusCode: null, lastError: undefined }),
      delivery("dlv_8KW19", "dest_alerts", "alert-relay", "failed", 6, [
        attempt(1, 4 * 60, 503, "retryable", 359, "Service unavailable"),
        attempt(2, 4 * 60 - 4, 503, "retryable", 356, "Service unavailable"),
        attempt(3, 4 * 60 - 12, 503, "retryable", 344, "Service unavailable"),
        attempt(4, 4 * 60 - 28, 503, "retryable", 351, "Service unavailable"),
        attempt(5, 4 * 60 - 60, 503, "retryable", 347, "Service unavailable"),
        attempt(6, 4 * 60 - 92, 503, "retryable", 349, "Service unavailable"),
      ], { lastError: "Retries exhausted — 503 Service unavailable" }),
    ],
  },
  {
    id: "evt_2YQc40Mz2j",
    type: "refund.created",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(90),
    payloadBytes: 1640,
    payload: stripeish("refund.created", 25000),
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=1b77…",
    },
    deliveries: [
      delivery("dlv_8KV73", "dest_orders", "orders-service", "delivered", 1, [
        attempt(1, 90, 200, "success", 84),
      ]),
      delivery("dlv_8KV74", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 90, 200, "success", 121),
      ]),
      delivery("dlv_8KV75", "dest_alerts", "alert-relay", "awaiting_retry", 4, [
        attempt(1, 90, 503, "retryable", 363, "Service unavailable"),
        attempt(2, 86, 503, "retryable", 357, "Service unavailable"),
        attempt(3, 78, 503, "retryable", 349, "Service unavailable"),
        attempt(4, 62, 503, "retryable", 355, "Service unavailable"),
      ], {
        nextAttemptAt: ago(-18),
        lastError: "503 Service unavailable",
      }),
    ],
  },
  {
    id: "evt_2YQb16Jq8f",
    type: "checkout.session.completed",
    source: "stripe",
    endpoint: "stripe-prod",
    receivedAt: ago(20),
    payloadBytes: 1830,
    payload: stripeish("checkout.session.completed", 32000),
    headers: {
      "content-type": "application/json",
      "stripe-signature": "t=176…,v1=0a55…",
    },
    deliveries: [
      delivery("dlv_8KU19", "dest_orders", "orders-service", "delivered", 1, [
        attempt(1, 20, 200, "success", 91),
      ]),
      delivery("dlv_8KU20", "dest_analytics", "analytics-ingest", "delivered", 1, [
        attempt(1, 20, 200, "success", 134),
      ]),
      delivery("dlv_8KU21", "dest_alerts", "alert-relay", "awaiting_retry", 1, [
        attempt(1, 20, 503, "retryable", 360, "Service unavailable"),
      ], {
        nextAttemptAt: ago(-2),
        lastError: "503 Service unavailable",
      }),
    ],
  },
];

export const FIXTURE_EVENTS = EVENTS;

export const FIXTURE_DESTINATIONS: Destination[] = [
  {
    id: "dest_orders",
    name: "orders-service",
    url: "https://ops.internal/orders/webhook",
    eventFilter: null,
    timeoutMs: 5000,
    concurrency: 5,
    paused: false,
    health: "healthy",
    lastDeliveryAt: ago(20),
    counts24h: { delivered: 842, awaitingRetry: 1, failed: 0 },
  },
  {
    id: "dest_analytics",
    name: "analytics-ingest",
    url: "https://metrics.internal/collect/webhook",
    eventFilter: null,
    timeoutMs: 5000,
    concurrency: 5,
    paused: false,
    health: "healthy",
    lastDeliveryAt: ago(20),
    counts24h: { delivered: 861, awaitingRetry: 0, failed: 0 },
  },
  {
    id: "dest_alerts",
    name: "alert-relay",
    url: "https://alerts.internal/hooks/undropped",
    eventFilter: "payment_intent.,charge.,refund.",
    timeoutMs: 5000,
    concurrency: 5,
    paused: false,
    health: "failing",
    lastFailure: { at: ago(18), reason: "503 Service unavailable" },
    counts24h: { delivered: 590, awaitingRetry: 2, failed: 6 },
  },
];

export const FIXTURE_INCIDENTS: Incident[] = [
  {
    id: "inc_a1",
    destinationId: "dest_alerts",
    destinationName: "alert-relay",
    status: "needs_intervention",
    openedAt: ago(39 * 60),
    counts: {
      events: 8,
      deliveries: 8,
      delivered: 0,
      awaitingRetry: 2,
      failed: 6,
    },
    lastFailure: { at: ago(18), reason: "503 Service unavailable" },
  },
  {
    id: "inc_b2",
    destinationId: "dest_orders",
    destinationName: "orders-service",
    status: "recovering",
    openedAt: ago(14 * 60),
    counts: {
      events: 3,
      deliveries: 3,
      delivered: 2,
      awaitingRetry: 1,
      failed: 0,
    },
    lastFailure: { at: ago(9 * 60), reason: "504 Gateway timeout" },
    lastSuccessAt: ago(3 * 60),
  },
];

export const FIXTURE_SIMULATORS: Simulator[] = [
  {
    id: "sim_ok",
    name: "sim-ok",
    url: "https://undropped.demo/simulators/sim-ok",
    description: "Returns 200 immediately.",
    mode: "ok",
    recovered: true,
    requestsReceived: 4382,
    lastResponse: "200 OK · 12ms",
  },
  {
    id: "sim_fail",
    name: "sim-fail",
    url: "https://undropped.demo/simulators/sim-fail",
    description: "Returns 500 on every request until switched to Recovered.",
    mode: "failing",
    recovered: false,
    requestsReceived: 1209,
    lastResponse: "500 Server Error · 3ms",
  },
  {
    id: "sim_slow",
    name: "sim-slow",
    url: "https://undropped.demo/simulators/sim-slow",
    description: "Responds after 8s — longer than the 5s delivery timeout.",
    mode: "slow",
    recovered: true,
    requestsReceived: 312,
    lastResponse: "Timeout at 5s (slow response)",
  },
];

/** Delivery-state totals for the Overview strip. */
export function stateTotals(events: WebhookEvent[]) {
  let delivered = 0;
  let awaiting = 0;
  let failed = 0;
  let inflight = 0;
  for (const e of events) {
    for (const d of e.deliveries) {
      if (d.status === "delivered") delivered++;
      else if (d.status === "awaiting_retry" || d.status === "pending")
        awaiting++;
      else if (d.status === "failed") failed++;
      else inflight++;
    }
  }
  return { delivered, awaiting, failed, inflight };
}
