import { api, ApiError } from "./client.js";
import type { Destination, Incident, Simulator } from "../fixtures/types.js";

export interface OverviewData {
  incidents: Incident[];
  sandbox: boolean;
  worker: string;
  ingestUrl: string;
  destinations: Destination[];
  totals: {
    events: number;
    overdue: number;
    unmatched: number;
    held: number;
    deliveries: number;
    delivered: number;
    inFlight: number;
    awaiting: number;
    failed: number;
  };
  latestEventAt?: string;
}

export interface EventListItem {
  id: string;
  type: string;
  source: string;
  endpoint: string;
  receivedAt: string;
  reference?: string;
  amount?: string;
  currency?: string;
  payloadBytes: number;
  deliveries: Array<{
    id: string;
    destinationId: string;
    destinationName: string;
    status: string;
    paused: boolean;
    url?: string;
    attemptCount: number;
    cycle: number;
    maxAttempts: number;
    nextAttemptAt?: string;
    lastStatusCode?: number | null;
    lastError?: string | null;
    deliveredAt?: string;
  }>;
}

export interface EventDetail extends EventListItem {
  headers: Record<string, string>;
  payload: unknown;
  deliveries: Array<
    EventListItem["deliveries"][number] & {
      attempts: Array<{
        id: string;
        attemptNumber: number;
        cycle: number;
        startedAt: string;
        statusCode: number | null;
        latencyMs: number | null;
        outcome: string;
        detail?: string | null;
      }>;
    }
  >;
}

export interface IncidentsData {
  active: Incident[];
  resolved: Incident[];
}

export interface Page {
  items: EventListItem[];
  next: string | null;
  remaining: number;
}
export interface SimulatorLive extends Simulator {
  attempts: number;
  delayMs: number;
}
export async function replayDelivery(id: string): Promise<number> {
  const r = await api.post<{ replayed: number }>(
    `/api/deliveries/${id}/replay`,
  );
  return r.replayed;
}

export async function replayIncident(id: string): Promise<number> {
  const r = await api.post<{ replayed: number }>(`/api/incidents/${id}/replay`);
  return r.replayed;
}

export async function setSimulatorMode(
  name: string,
  patch: {
    recovered?: boolean;
    mode?: "ok" | "failing" | "slow";
    delayMs?: number;
  },
): Promise<void> {
  await api.post(`/api/simulators/${name}/mode`, patch);
}

export interface DestinationDraft {
  name: string;
  url: string;
  eventFilter?: string | null;
  timeoutMs: number;
  concurrency: number;
  headers?: Record<string, string>;
}

export async function createDestination(
  draft: DestinationDraft,
): Promise<Destination> {
  return api.post<Destination>("/api/destinations", {
    name: draft.name,
    url: draft.url,
    event_filter: draft.eventFilter || null,
    timeout_ms: draft.timeoutMs,
    concurrency_limit: draft.concurrency,
    headers: draft.headers ?? {},
  });
}

export async function setDestinationPaused(
  id: string,
  paused: boolean,
): Promise<void> {
  await api.patch(`/api/destinations/${id}`, { paused });
}

export function apiErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Request failed.";
}
