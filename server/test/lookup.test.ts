import { describe, expect, it } from "vitest";
import { makeValidatedLookup } from "../src/engine/deliver.js";

/** The validated lookup must handle both callback forms node uses. */

function callLookup(
  allowPrivate: boolean,
  resolver: (h: string) => Promise<Array<{ address: string; family: number }>>,
  opts: { all?: boolean },
): Promise<{ err?: Error; address?: unknown; family?: number }> {
  return new Promise((resolve) => {
    const lookup = makeValidatedLookup(allowPrivate, resolver);
    lookup(
      "example.test",
      opts as never,
      (err, address, family) => resolve({ err: err ?? undefined, address, family }),
    );
  });
}

describe("validated transport lookup", () => {
  it("returns the array form when options.all is set (autoSelectFamily path)", async () => {
    const r = await callLookup(
      true,
      async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "2606:2800:220:1::1", family: 6 },
      ],
      { all: true },
    );
    expect(r.err).toBeUndefined();
    expect(r.address).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("returns the single form when options.all is not set", async () => {
    const r = await callLookup(
      true,
      async () => [{ address: "93.184.216.34", family: 4 }],
      {},
    );
    expect(r.err).toBeUndefined();
    expect(r.address).toBe("93.184.216.34");
    expect(r.family).toBe(4);
  });

  it("refuses to dial when any resolved address is private (rebinding guard)", async () => {
    const r = await callLookup(
      false,
      // A rebind: the public answer and a private answer in one set.
      async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ],
      { all: true },
    );
    expect(r.err).toBeDefined();
    expect((r.err as NodeJS.ErrnoException).code).toBe("EPRIVATE");
    expect((r.err as Error).message).toMatch(/169\.254\.169\.254/);
    expect(r.address).toBe("");
  });

  it("pins to the first validated address in allow-private (dev) mode", async () => {
    const r = await callLookup(
      true,
      async () => [{ address: "::1", family: 6 }],
      { all: true },
    );
    expect(r.address).toEqual([{ address: "::1", family: 6 }]);
  });
});
