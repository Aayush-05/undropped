import type { AttemptOutcome, DeliveryStatus, DestinationHealth, IncidentStatus } from "../fixtures/types";
import type { Tone } from "../components/ui/Status";
/** One shared vocabulary so status reads identically on every screen. */

export interface Meta {
  tone: Tone;
  label: string;
  pulse?: boolean;
}

export function deliveryMeta(status: DeliveryStatus): Meta {
  switch (status) {
    case "delivered":
      return { tone: "ok", label: "Delivered" };
    case "awaiting_retry":
      return { tone: "warn", label: "Awaiting retry" };
    case "failed":
      return { tone: "danger", label: "Failed — needs replay" };
    case "in_flight":
      return { tone: "neutral", label: "In flight", pulse: true };
    case "pending":
      return { tone: "neutral", label: "Pending" };
  }
}

export function incidentMeta(status: IncidentStatus): Meta {
  switch (status) {
    case "recovering":
      return { tone: "warn", label: "Recovering automatically" };
    case "needs_intervention":
      return { tone: "danger", label: "Needs intervention" };
    case "resolved":
      return { tone: "ok", label: "Resolved" };
  }
}

export function healthMeta(health: DestinationHealth): Meta {
  switch (health) {
    case "healthy":
      return { tone: "ok", label: "Healthy" };
    case "degraded":
      return { tone: "warn", label: "Degraded — recovering" };
    case "failing":
      return { tone: "danger", label: "Failing" };
    case "paused":
      return { tone: "neutral", label: "Paused" };
    case "idle":
      return { tone: "neutral", label: "No deliveries yet" };
  }
}

export function outcomeMeta(
  outcome: AttemptOutcome,
  statusCode: number | null,
): { tone: Tone; code: string; reason: string } {
  if (outcome === "success") {
    return { tone: "ok", code: String(statusCode ?? 200), reason: "Delivered" };
  }
  if (outcome === "non_retryable") {
    return {
      tone: "danger",
      code: String(statusCode ?? 0),
      reason: "Non-retryable response — no further attempts",
    };
  }
  if (outcome === "timeout") {
    return { tone: "warn", code: "timeout", reason: "Destination did not respond within the timeout" };
  }
  if (outcome === "network_error") {
    return { tone: "warn", code: "error", reason: "Connection failed before a response arrived" };
  }
  return {
    tone: "warn",
    code: String(statusCode ?? 0),
    reason: "Retryable response — another attempt is scheduled",
  };
}

/** Worst-of aggregation for an event's delivery row: failed beats in-flight beats awaiting beats delivered. */
export type EventRollup = "delivered" | "awaiting" | "in_flight" | "failed";

/** Needs intervention outranks recovering — the actionable problem leads. */
const SEVERITY: Record<string, number> = {
  needs_intervention: 2,
  recovering: 1,
  resolved: 0,
};

export function sortIncidents<T extends { status: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => SEVERITY[b.status] - SEVERITY[a.status]);
}

export function eventRollup(deliveries: Array<{ status: DeliveryStatus }>): EventRollup {
  let awaiting = false;
  let inFlight = false;
  for (const d of deliveries) {
    if (d.status === "failed") return "failed";
    if (d.status === "awaiting_retry" || d.status === "pending") awaiting = true;
    if (d.status === "in_flight") inFlight = true;
  }
  if (inFlight) return "in_flight";
  if (awaiting) return "awaiting";
  return "delivered";
}
