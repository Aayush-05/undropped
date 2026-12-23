import type {
  Destination,
  Incident,
  WebhookEvent,
} from "./types";

/*
 * Every displayed metric is derived from the shared event dataset —
 * destination stats, incident counts and overview totals can never
 * disagree with each other.
 */

/** An incident episode covers the destination's deliveries for events
 *  received (or first attempted) inside the window, counting only
 *  deliveries that actually failed at least once. */
export function deriveIncident(
  def: {
    id: string;
    destinationId: string;
    destinationName: string;
    status: Incident["status"];
    openedAt: string;
    closedAt?: string;
  },
  events: WebhookEvent[],
): Incident {
  const open = new Date(def.openedAt).getTime();
  const close = def.closedAt ? new Date(def.closedAt).getTime() : Infinity;

  const incident: Incident = {
    id: def.id,
    destinationId: def.destinationId,
    destinationName: def.destinationName,
    status: def.status,
    openedAt: def.openedAt,
    closedAt: def.closedAt,
    counts: { events: 0, deliveries: 0, delivered: 0, awaitingRetry: 0, failed: 0 },
  };

  let lastFailure: Incident["lastFailure"];
  let lastSuccessAt: string | undefined;

  for (const ev of events) {
    const received = new Date(ev.receivedAt).getTime();
    if (received < open || received > close) continue;
    const d = ev.deliveries.find((x) => x.destinationId === def.destinationId);
    if (!d) continue;
    const hasFailure = d.attempts.some((a) => a.outcome !== "success");
    if (!hasFailure && d.status !== "failed") continue; // clean first-try delivery, not part of the episode

    incident.counts.events++;
    incident.counts.deliveries++;
    if (d.status === "delivered") incident.counts.delivered++;
    else if (d.status === "failed") incident.counts.failed++;
    else incident.counts.awaitingRetry++;

    const last = d.attempts[d.attempts.length - 1];
    if (last && last.outcome !== "success") {
      const at = last.startedAt;
      if (!lastFailure || at > lastFailure.at) {
        lastFailure = {
          at,
          reason: d.lastError ?? last.detail ?? "Request failed",
        };
      }
    }
    const success = d.attempts.find((a) => a.outcome === "success");
    if (success && (!lastSuccessAt || success.startedAt > lastSuccessAt)) {
      lastSuccessAt = success.startedAt;
    }
  }

  incident.lastFailure = lastFailure;
  incident.lastSuccessAt = lastSuccessAt;
  return incident;
}

export function deriveDestination(
  base: {
    id: string;
    name: string;
    url: string;
    eventFilter: string | null;
    timeoutMs: number;
    concurrency: number;
    paused: boolean;
  },
  events: WebhookEvent[],
  incidents: Incident[],
): Destination {
  const counts = { delivered: 0, inFlight: 0, awaitingRetry: 0, failed: 0 };
  let lastDeliveryAt: string | undefined;
  let lastFailure: Destination["lastFailure"];
  let anyDelivery = false;

  for (const ev of events) {
    const d = ev.deliveries.find((x) => x.destinationId === base.id);
    if (!d) continue;
    anyDelivery = true;
    if (d.status === "delivered") counts.delivered++;
    else if (d.status === "in_flight") counts.inFlight++;
    else if (d.status === "failed") counts.failed++;
    else counts.awaitingRetry++;

    const success = d.attempts.find((a) => a.outcome === "success");
    if (success && (!lastDeliveryAt || success.startedAt > lastDeliveryAt)) {
      lastDeliveryAt = success.startedAt;
    }
    const last = d.attempts[d.attempts.length - 1];
    if (last && last.outcome !== "success" && d.status !== "failed") {
      // live failures (not exhausted ones) set the destination's lastFailure
      if (!lastFailure || last.startedAt > lastFailure.at) {
        lastFailure = {
          at: last.startedAt,
          reason: d.lastError ?? last.detail ?? "Request failed",
        };
      }
    } else if (last && last.outcome !== "success" && d.status === "failed") {
      if (!lastFailure || last.startedAt > lastFailure.at) {
        lastFailure = {
          at: last.startedAt,
          reason: d.lastError ?? last.detail ?? "Request failed",
        };
      }
    }
  }

  const openIncident = incidents.find(
    (i) => i.destinationId === base.id && i.status !== "resolved",
  );

  let health: Destination["health"];
  if (base.paused) health = "paused";
  else if (!anyDelivery) health = "idle";
  else if (openIncident?.status === "needs_intervention") health = "failing";
  else if (openIncident?.status === "recovering") health = "degraded";
  else health = "healthy";

  return {
    ...base,
    health,
    lastDeliveryAt,
    lastFailure,
    counts24h: counts,
  };
}

export interface StateTotals {
  events: number;
  deliveries: number;
  delivered: number;
  inFlight: number;
  awaiting: number;
  failed: number;
}

export function stateTotals(events: WebhookEvent[]): StateTotals {
  const t: StateTotals = {
    events: events.length,
    deliveries: 0,
    delivered: 0,
    inFlight: 0,
    awaiting: 0,
    failed: 0,
  };
  for (const ev of events) {
    for (const d of ev.deliveries) {
      t.deliveries++;
      if (d.status === "delivered") t.delivered++;
      else if (d.status === "in_flight") t.inFlight++;
      else if (d.status === "failed") t.failed++;
      else t.awaiting++;
    }
  }
  return t;
}

/** Healthy preview: every failure resolved — the same dataset, transformed,
 *  so derived counts stay consistent. */
export function healthyEvents(events: WebhookEvent[]): WebhookEvent[] {
  return events.map((ev) => ({
    ...ev,
    deliveries: ev.deliveries.map((d, i) => ({
      ...d,
      status: "delivered" as const,
      lastStatusCode: 200,
      lastError: undefined,
      nextAttemptAt: undefined,
      attempts:
        d.attempts.some((a) => a.outcome === "success")
          ? d.attempts.filter((a) => a.outcome === "success").slice(0, 1)
          : [
              {
                id: `${d.id}-hs`,
                attemptNumber: 1,
                startedAt: ev.receivedAt,
                statusCode: 200,
                latencyMs: 90 + i,
                outcome: "success" as const,
              },
            ],
    })),
  }));
}
