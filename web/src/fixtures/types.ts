/*
 * Fixture types double as the future API contract: the Milestone 4
 * integration swaps fixture modules for real endpoints without touching
 * screen structure.
 */

export type DeliveryStatus =
  "delivered" | "awaiting_retry" | "failed" | "in_flight" | "pending";

export type AttemptOutcome =
  "success" | "retryable" | "non_retryable" | "timeout" | "network_error";

export interface Attempt {
  id: string;
  attemptNumber: number;
  startedAt: string; // ISO
  statusCode: number | null;
  latencyMs: number | null;
  outcome: AttemptOutcome;
  /** Truncated response body or error text */
  detail?: string;
}

export interface Delivery {
  id: string; // stable across retries · the idempotency key
  destinationId: string;
  destinationName: string;
  status: DeliveryStatus;
  attemptCount: number;
  /** Replay cycle: 1 = original, 2+ = after manual replay. */
  cycle?: number;
  maxAttempts: number;
  nextAttemptAt?: string;
  lastStatusCode?: number | null;
  lastError?: string;
  deliveredAt?: string;
  attempts: Attempt[];
}

export interface WebhookEvent {
  id: string;
  type: string;
  source: string;
  endpoint: string;
  receivedAt: string; // ISO
  payloadBytes: number;
  payload: unknown;
  headers: Record<string, string>;
  deliveries: Delivery[];
}

export type IncidentStatus = "recovering" | "needs_intervention" | "resolved";

export interface IncidentCounts {
  events: number;
  deliveries: number;
  delivered: number;
  awaitingRetry: number;
  failed: number;
}

export interface Incident {
  id: string;
  destinationId: string;
  destinationName: string;
  status: IncidentStatus;
  openedAt: string;
  closedAt?: string;
  counts: IncidentCounts & { manual?: number; overdue?: number };
  paused?: boolean;
  nextAt?: string;
  lastFailure?: { at: string; reason: string };
  lastSuccessAt?: string;
}

export type DestinationHealth =
  "healthy" | "degraded" | "failing" | "paused" | "idle";

export interface Destination {
  id: string;
  name: string;
  url: string;
  eventFilter: string | null;
  timeoutMs: number;
  concurrency: number;
  paused: boolean;
  health: DestinationHealth;
  lastDeliveryAt?: string;
  lastFailure?: { at: string; reason: string };
  counts24h: {
    pending?: number;
    delivered: number;
    inFlight: number;
    awaitingRetry: number;
    failed: number;
  };
}

export type SimulatorMode = "ok" | "failing" | "slow";

export interface Simulator {
  id: string;
  name: string;
  url: string;
  description: string;
  mode: SimulatorMode;
  recovered: boolean;
}

export type Scenario = "active" | "healthy" | "empty" | "loading" | "error";
