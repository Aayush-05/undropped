import { expect, it } from "vitest";
import { eventParams } from "./eventParams";

it("opens a row while a new search is pending without retaining an old cursor", () => {
  const page = new URLSearchParams("q=old&cursor=page2&status=failed");
  const next = eventParams(page, "ORD-12", "event-12");
  expect(Object.fromEntries(next)).toEqual({
    q: "ORD-12",
    status: "failed",
    id: "event-12",
  });
  expect(page.get("q")).toBe("old");
});

it("preserves pagination on a normal click and clears selection on a fresh search", () => {
  const page = new URLSearchParams("q=order&cursor=page2&batch=abc");
  const selected = eventParams(page, "order", "event-42");
  expect(selected.get("cursor")).toBe("page2");
  expect(eventParams(selected, "").toString()).toBe("batch=abc");
});
