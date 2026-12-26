import { it, expect } from "vitest";
import { eventState, display } from "./Delivery";
import type { EventListItem } from "../api/data";
function event(...statuses: string[]): EventListItem {
  return {
    id: "event",
    type: "payment",
    endpoint: "demo",
    source: "demo",
    receivedAt: "",
    payloadBytes: 1,
    deliveries: statuses.map((status, i) => ({
      id: String(i),
      destinationId: String(i),
      destinationName: "app" + i,
      status,
      paused: false,
      attemptCount: 1,
      cycle: 1,
      maxAttempts: 6,
      nextAttemptAt: "2020-01-01T00:00:00Z",
    })),
  };
}
it("never marks an unrouted event delivered", () => {
  expect(eventState(event())[1]).toBe("No route");
});
it("distinguishes a failed or overdue delivery from a completed sibling", () => {
  expect(eventState(event("delivered", "failed"))[1]).toBe("Failed");
  expect(eventState(event("delivered", "awaiting_retry"))[1]).toBe("Overdue");
  expect(eventState(event("delivered", "in_flight"))[1]).toBe("Queued");
  expect(eventState(event("delivered", "delivered"))[1]).toBe("Delivered");
});
it("leaves user-defined names intact", () => {
  expect(display("constructor")).toBe("constructor");
  expect(display("sim-fail")).toBe("Orders API");
});
