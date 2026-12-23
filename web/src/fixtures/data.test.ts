import { describe, it, expect } from "vitest";
import { BASE_DESTINATIONS, FIXTURE_EVENTS, INCIDENT_DEFS } from "./data";
import { matchesEventFilter } from "../lib/filter";
import {
  deriveDestination,
  deriveIncident,
  healthyEvents,
  stateTotals,
} from "./derive";

/*
 * Regression tests for the fixture dataset and its derivations — the same
 * consistency rules the design review audits manually. These guard against
 * reintroducing the three classes of defect found in review:
 * destinations receiving events their filter excludes, non-chronological
 * or self-contradictory attempt histories, and totals that disagree
 * between screens.
 */

const incidents = INCIDENT_DEFS.map((d) => deriveIncident(d, FIXTURE_EVENTS));
const destinations = BASE_DESTINATIONS.map((b) =>
  deriveDestination(b, FIXTURE_EVENTS, incidents),
);

describe("destination event filters", () => {
  it("never deliver events their filter excludes", () => {
    for (const base of BASE_DESTINATIONS) {
      if (!base.eventFilter) continue;
      for (const ev of FIXTURE_EVENTS) {
        const d = ev.deliveries.find((x) => x.destinationId === base.id);
        if (d) {
          expect(
            matchesEventFilter(base.eventFilter, ev.type),
            `${base.name} has a delivery for ${ev.type}, which its filter excludes`,
          ).toBe(true);
        }
      }
    }
  });

  it("filtered-out destinations produce no delivery rows at all", () => {
    // alert-relay filters on payment_intent./charge./refund.
    const alert = BASE_DESTINATIONS.find((d) => d.id === "dest_alerts")!;
    const nonMatching = FIXTURE_EVENTS.filter(
      (e) => !matchesEventFilter(alert.eventFilter!, e.type),
    );
    for (const ev of nonMatching) {
      expect(ev.deliveries.some((d) => d.destinationId === "dest_alerts")).toBe(false);
    }
    expect(nonMatching.length).toBeGreaterThan(0); // the filter is exercised
  });
});

describe("attempt chronology", () => {
  it("attempt timestamps strictly increase with attempt numbers", () => {
    for (const ev of FIXTURE_EVENTS) {
      for (const d of ev.deliveries) {
        const times = d.attempts.map((a) => new Date(a.startedAt).getTime());
        for (let i = 1; i < times.length; i++) {
          expect(times[i]).toBeGreaterThan(times[i - 1]);
        }
        for (let i = 0; i < d.attempts.length; i++) {
          expect(d.attempts[i].attemptNumber).toBe(i + 1);
        }
      }
    }
  });

  it("no attempt happens before its event was received", () => {
    for (const ev of FIXTURE_EVENTS) {
      const received = new Date(ev.receivedAt).getTime();
      for (const d of ev.deliveries) {
        for (const a of d.attempts) {
          expect(new Date(a.startedAt).getTime()).toBeGreaterThanOrEqual(received);
        }
      }
    }
  });

  it("delivered deliveries contain a success attempt; failed ones do not", () => {
    for (const ev of FIXTURE_EVENTS) {
      for (const d of ev.deliveries) {
        if (d.status === "delivered") {
          expect(
            d.attempts.some((a) => a.outcome === "success"),
            `${d.id} is delivered but has no success attempt`,
          ).toBe(true);
        }
        if (d.status === "failed") {
          expect(d.attempts.some((a) => a.outcome === "success")).toBe(false);
          expect(d.attempts.length).toBe(d.maxAttempts);
        }
        if (d.status === "awaiting_retry") {
          expect(d.attempts.length).toBeLessThan(d.maxAttempts);
          expect(d.nextAttemptAt).toBeTruthy();
        }
      }
    }
  });
});

describe("delivery accounting", () => {
  it("totals reconcile across derivations", () => {
    const totals = stateTotals(FIXTURE_EVENTS);
    const sum = destinations.reduce(
      (acc, d) => ({
        delivered: acc.delivered + d.counts24h.delivered,
        inFlight: acc.inFlight + d.counts24h.inFlight,
        awaiting: acc.awaiting + d.counts24h.awaitingRetry,
        failed: acc.failed + d.counts24h.failed,
      }),
      { delivered: 0, inFlight: 0, awaiting: 0, failed: 0 },
    );
    expect(sum).toEqual({
      delivered: totals.delivered,
      inFlight: totals.inFlight,
      awaiting: totals.awaiting,
      failed: totals.failed,
    });
  });

  it("incident counts match delivery states within the episode", () => {
    for (const inc of incidents) {
      const c = inc.counts;
      expect(c.deliveries).toBe(c.delivered + c.awaitingRetry + c.failed);
      expect(c.delivered).toBeGreaterThanOrEqual(0);
      if (inc.status === "needs_intervention") {
        expect(c.failed).toBeGreaterThan(0);
      }
      if (inc.status === "recovering") {
        expect(c.failed).toBe(0);
        expect(c.awaitingRetry).toBeGreaterThan(0);
      }
      if (inc.status === "resolved") {
        expect(c.failed).toBe(0);
        expect(c.awaitingRetry).toBe(0);
      }
    }
  });

  it("active and healthy views keep totals consistent", () => {
    const healthy = healthyEvents(FIXTURE_EVENTS);
    const t = stateTotals(healthy);
    expect(t.failed).toBe(0);
    expect(t.awaiting).toBe(0);
    expect(t.delivered + t.inFlight).toBe(t.deliveries);
  });

  it("events and deliveries stay distinct concepts", () => {
    const totals = stateTotals(FIXTURE_EVENTS);
    expect(totals.deliveries).toBeGreaterThan(totals.events);
    // every event has at most one delivery per destination
    for (const ev of FIXTURE_EVENTS) {
      const ids = ev.deliveries.map((d) => d.destinationId);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
