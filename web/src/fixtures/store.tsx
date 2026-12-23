import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  BASE_DESTINATIONS,
  FIXTURE_EVENTS,
  FIXTURE_SIMULATORS,
  INCIDENT_DEFS,
} from "./data";
import {
  deriveDestination,
  deriveIncident,
  healthyEvents,
} from "./derive";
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

/**
 * Preview scenarios exist so the design review can see active, healthy,
 * empty, loading and error states. Loading and error render designed
 * states — they never fabricate data.
 */
const FixtureContext = createContext<FixtureStore | null>(null);

export function FixtureProvider({ children }: { children: ReactNode }) {
  const [scenario, setScenario] = useState<Scenario>("active");

  const store = useMemo<FixtureStore>(() => {
    // Loading and error previews render designed states over the active
    // dataset — the requested scenario label is preserved so pages can
    // branch on it.
    if (scenario === "loading" || scenario === "error") {
      return { ...build("active", setScenario), scenario, setScenario };
    }
    return build(scenario, setScenario);
  }, [scenario]);

  return (
    <FixtureContext.Provider value={store}>
      {children}
    </FixtureContext.Provider>
  );
}

function build(
  scenario: Scenario,
  setScenario: (s: Scenario) => void,
): FixtureStore {
  if (scenario === "healthy") {
    const events = healthyEvents(FIXTURE_EVENTS);
    const incidents = INCIDENT_DEFS.filter((d) => d.status === "resolved").map(
      (d) => deriveIncident(d, events),
    );
    return {
      scenario: "healthy",
      setScenario,
      events,
      incidents,
      destinations: BASE_DESTINATIONS.map((b) =>
        deriveDestination(b, events, incidents),
      ),
      simulators: FIXTURE_SIMULATORS,
    };
  }
  if (scenario === "empty") {
    return {
      scenario: "empty",
      setScenario,
      events: [],
      incidents: [],
      destinations: BASE_DESTINATIONS.map((b) =>
        deriveDestination(b, [], []),
      ),
      simulators: FIXTURE_SIMULATORS,
    };
  }
  const incidents = INCIDENT_DEFS.map((d) => deriveIncident(d, FIXTURE_EVENTS));
  return {
    scenario: "active",
    setScenario,
    events: FIXTURE_EVENTS,
    incidents,
    destinations: BASE_DESTINATIONS.map((b) =>
      deriveDestination(b, FIXTURE_EVENTS, incidents),
    ),
    simulators: FIXTURE_SIMULATORS,
  };
}

export function useFixtures(): FixtureStore {
  const ctx = useContext(FixtureContext);
  if (!ctx) throw new Error("useFixtures must be used inside FixtureProvider");
  return ctx;
}
