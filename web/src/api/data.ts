import { useMemo } from "react";
import { useLive, type LiveState } from "./useLive.js";
import { api, ApiError } from "./client.js";
import { useFixtures } from "../fixtures/store.js";
import { stateTotals } from "../fixtures/derive.js";
import type {
  Destination,
  Incident,
  Simulator,
  WebhookEvent,
} from "../fixtures/types.js";

/**
 * Screen data hooks. With VITE_ENABLE_FIXTURES=1 (local design preview
 * only) they serve the fixture store mapped into the API shapes; the
 * normal build always reads the real backend.
 */

export const FIXTURES_ENABLED = import.meta.env.VITE_ENABLE_FIXTURES === "1";

export interface OverviewData {
  incidents: Incident[];
  destinations: Destination[];
  totals: {
    events: number;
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
  payloadBytes: number;
  deliveries: Array<{
    id: string;
    destinationId: string;
    destinationName: string;
    status: string;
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

export function useOverview(): LiveState<OverviewData> {
  const live = useLive<OverviewData>("/api/overview");
  const store = useFixtures();
  const fixtures = useMemo<LiveState<OverviewData>>(
    () => ({
      data: {
        incidents: store.incidents.filter((i) => i.status !== "resolved"),
        destinations: store.destinations,
        totals: stateTotals(store.events),
        latestEventAt: store.events[0]?.receivedAt,
      },
      loading: false,
      error: null,
      stale: false,
      needsAuth: false,
      refresh: async () => {},
    }),
    [store],
  );
  if (FIXTURES_ENABLED && store.scenario !== "loading" && store.scenario !== "error") {
    // Preserve the designed loading/error preview states in fixture mode.
    return fixtures;
  }
  return live;
}

function eventListItem(ev: WebhookEvent): EventListItem {
  return {
    id: ev.id,
    type: ev.type,
    source: ev.source,
    endpoint: ev.endpoint,
    receivedAt: ev.receivedAt,
    payloadBytes: ev.payloadBytes,
    deliveries: ev.deliveries.map((d) => ({
      id: d.id,
      destinationId: d.destinationId,
      destinationName: d.destinationName,
      status: d.status,
      attemptCount: d.attemptCount,
      cycle: d.cycle ?? 1,
      maxAttempts: d.maxAttempts,
      nextAttemptAt: d.nextAttemptAt,
      lastStatusCode: d.lastStatusCode,
      lastError: d.lastError,
      deliveredAt: d.deliveredAt,
    })),
  };
}

export function useEvents(params: {
  q?: string;
  destinationId?: string;
  status: "all" | "delivered" | "awaiting" | "failed";
}): LiveState<EventListItem[]> {
  const qs = new URLSearchParams({ status: params.status });
  if (params.q) qs.set("q", params.q);
  if (params.destinationId) qs.set("destination_id", params.destinationId);
  const path = FIXTURES_ENABLED ? null : `/api/events?${qs.toString()}`;
  const live = useLive<EventListItem[]>(path);

  const store = useFixtures();
  const fixtures = useMemo<LiveState<EventListItem[]>>(() => {
    const rollup = (ev: WebhookEvent): string => {
      if (ev.deliveries.some((d) => d.status === "failed")) return "failed";
      if (ev.deliveries.some((d) => ["awaiting_retry", "pending"].includes(d.status))) return "awaiting";
      if (ev.deliveries.some((d) => d.status === "in_flight")) return "awaiting";
      return "delivered";
    };
    const q = (params.q ?? "").toLowerCase();
    let events = store.events;
    if (q) {
      events = events.filter((e) =>
        `${e.type} ${e.source} ${e.id} ${e.endpoint}`.toLowerCase().includes(q),
      );
    }
    if (params.destinationId) {
      events = events.filter((e) =>
        e.deliveries.some((d) => d.destinationId === params.destinationId),
      );
    }
    events = events.filter((e) => params.status === "all" || rollup(e) === params.status);
    return {
      data: events.map(eventListItem),
      loading: store.scenario === "loading",
      error: null,
      stale: false,
      needsAuth: false,
      refresh: async () => {},
    };
  }, [store, params.q, params.destinationId, params.status]);

  if (FIXTURES_ENABLED) return fixtures;
  return live;
}

export function useEventDetail(id: string | null): LiveState<EventDetail | null> {
  const live = useLive<EventDetail | null>(id && !FIXTURES_ENABLED ? `/api/events/${id}` : null);
  const store = useFixtures();
  const fixtures = useMemo<LiveState<EventDetail | null>>(() => {
    const ev = store.events.find((e) => e.id === id) ?? null;
    return {
      data: ev
        ? {
            ...eventListItem(ev),
            headers: ev.headers,
            payload: ev.payload,
            deliveries: ev.deliveries.map((d) => ({
              id: d.id,
              destinationId: d.destinationId,
              destinationName: d.destinationName,
              status: d.status,
              attemptCount: d.attemptCount,
              cycle: d.cycle ?? 1,
              maxAttempts: d.maxAttempts,
              nextAttemptAt: d.nextAttemptAt,
              lastStatusCode: d.lastStatusCode,
              lastError: d.lastError,
              deliveredAt: d.deliveredAt,
              attempts: d.attempts.map((a) => ({
                id: a.id,
                attemptNumber: a.attemptNumber,
                cycle: d.cycle ?? 1,
                startedAt: a.startedAt,
                statusCode: a.statusCode,
                latencyMs: a.latencyMs,
                outcome: a.outcome,
                detail: a.detail,
              })),
            })),
          }
        : null,
      loading: false,
      error: null,
      stale: false,
      needsAuth: false,
      refresh: async () => {},
    };
  }, [store, id]);

  if (FIXTURES_ENABLED) return fixtures;
  return live;
}

export function useIncidents(): LiveState<IncidentsData> {
  const live = useLive<IncidentsData>("/api/incidents");
  const store = useFixtures();
  const fixtures = useMemo<LiveState<IncidentsData>>(
    () => ({
      data: {
        active: store.incidents.filter((i) => i.status !== "resolved"),
        resolved: store.incidents.filter((i) => i.status === "resolved"),
      },
      loading: false,
      error: null,
      stale: false,
      needsAuth: false,
      refresh: async () => {},
    }),
    [store],
  );
  if (FIXTURES_ENABLED) return fixtures;
  return live;
}

export function useDestinations(): LiveState<Destination[]> {
  const live = useLive<Destination[]>("/api/destinations");
  const store = useFixtures();
  const fixtures = useMemo<LiveState<Destination[]>>(
    () => ({
      data: store.destinations,
      loading: false,
      error: null,
      stale: false,
      needsAuth: false,
      refresh: async () => {},
    }),
    [store],
  );
  if (FIXTURES_ENABLED) return fixtures;
  return live;
}

export interface SimulatorLive extends Simulator {
  attempts?: number;
}

export function useSimulators(): LiveState<SimulatorLive[]> {
  const live = useLive<SimulatorLive[]>("/api/simulators");
  const store = useFixtures();
  const fixtures = useMemo<LiveState<SimulatorLive[]>>(
    () => ({
      data: store.simulators,
      loading: false,
      error: null,
      stale: false,
      needsAuth: false,
      refresh: async () => {},
    }),
    [store],
  );
  if (FIXTURES_ENABLED) return fixtures;
  return live;
}

/* ---- actions (real backend calls; fixture mode still talks to the
   server so the playground test bench works in dev too) ---- */

export async function replayDelivery(id: string): Promise<number> {
  const r = await api.post<{ replayed: number }>(`/api/deliveries/${id}/replay`);
  return r.replayed;
}

export async function replayIncident(id: string): Promise<number> {
  const r = await api.post<{ replayed: number }>(`/api/incidents/${id}/replay`);
  return r.replayed;
}

export async function setSimulatorMode(
  name: string,
  patch: { recovered?: boolean; mode?: "ok" | "failing" | "slow"; delayMs?: number },
): Promise<void> {
  await api.post(`/api/simulators/${name}/mode`, patch);
}

export async function playgroundSend(
  count: number,
  size: "normal" | "large" = "normal",
): Promise<{ sent: number; deliveries: number; eventIds: string[] }> {
  return api.post<{ sent: number; deliveries: number; eventIds: string[] }>(
    "/api/playground/send",
    { count, size },
  );
}

export interface DestinationDraft {
  name: string;
  url: string;
  eventFilter?: string | null;
  timeoutMs: number;
  concurrency: number;
  headers?: Record<string, string>;
}

export async function createDestination(draft: DestinationDraft): Promise<Destination> {
  return api.post<Destination>("/api/destinations", {
    name: draft.name,
    url: draft.url,
    event_filter: draft.eventFilter || null,
    timeout_ms: draft.timeoutMs,
    concurrency_limit: draft.concurrency,
    headers: draft.headers ?? {},
  });
}

export async function setDestinationPaused(id: string, paused: boolean): Promise<void> {
  await api.patch(`/api/destinations/${id}`, { paused });
}

export function apiErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Request failed.";
}
