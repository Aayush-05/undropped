import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  FIXTURE_DESTINATIONS,
  FIXTURE_EVENTS,
  FIXTURE_INCIDENTS,
  FIXTURE_SIMULATORS,
} from "./data";
import type {
  Destination,
  Incident,
  Scenario,
  Simulator,
  WebhookEvent,
} from "./types";

interface FixtureStore {
  scenario: Scenario;
  setScenario: (s: Scenario) => void;
  events: WebhookEvent[];
  incidents: Incident[];
  destinations: Destination[];
  simulators: Simulator[];
}

/** Preview scenarios let the design review see active, healthy and empty states. */
function healthyEvents(events: WebhookEvent[]): WebhookEvent[] {
  return events.map((ev) => ({
    ...ev,
    deliveries: ev.deliveries.map((d, i) => ({
      ...d,
      status: "delivered" as const,
      lastStatusCode: 200,
      lastError: undefined,
      nextAttemptAt: undefined,
      attempts:
        d.status === "delivered"
          ? d.attempts
          : [
              {
                id: d.attempts[d.attempts.length - 1]?.id ?? `${d.id}-a1`,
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

const FixtureContext = createContext<FixtureStore | null>(null);

export function FixtureProvider({ children }: { children: ReactNode }) {
  const [scenario, setScenario] = useState<Scenario>("active");

  const store = useMemo<FixtureStore>(() => {
    if (scenario === "healthy") {
      const events = healthyEvents(FIXTURE_EVENTS);
      return {
        scenario,
        setScenario,
        events,
        incidents: [],
        destinations: FIXTURE_DESTINATIONS.map((d) => ({
          ...d,
          health: "healthy" as const,
          lastFailure: undefined,
          counts24h: {
            delivered: events.length,
            awaitingRetry: 0,
            failed: 0,
          },
        })),
        simulators: FIXTURE_SIMULATORS,
      };
    }
    if (scenario === "empty") {
      return {
        scenario,
        setScenario,
        events: [],
        incidents: [],
        destinations: FIXTURE_DESTINATIONS.map((d) => ({
          ...d,
          health: "idle" as const,
          lastDeliveryAt: undefined,
          lastFailure: undefined,
          counts24h: { delivered: 0, awaitingRetry: 0, failed: 0 },
        })),
        simulators: FIXTURE_SIMULATORS,
      };
    }
    return {
      scenario,
      setScenario,
      events: FIXTURE_EVENTS,
      incidents: FIXTURE_INCIDENTS,
      destinations: FIXTURE_DESTINATIONS,
      simulators: FIXTURE_SIMULATORS,
    };
  }, [scenario]);

  return <FixtureContext.Provider value={store}>{children}</FixtureContext.Provider>;
}

export function useFixtures(): FixtureStore {
  const ctx = useContext(FixtureContext);
  if (!ctx) throw new Error("useFixtures must be used inside FixtureProvider");
  return ctx;
}
