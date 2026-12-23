import { describe, expect, it } from "vitest";
import { backoffDelayMs, classifyStatus, parseRetryAfter } from "../src/engine/retry.js";
import { loadConfig } from "../src/config.js";

const cfg = { ...loadConfig() };

describe("status classification", () => {
  it("treats 2xx as success", () => {
    expect(classifyStatus(200)).toBe("success");
    expect(classifyStatus(201)).toBe("success");
    expect(classifyStatus(204)).toBe("success");
  });

  it("retries 408, 429 and 5xx", () => {
    expect(classifyStatus(408)).toBe("retryable");
    expect(classifyStatus(429)).toBe("retryable");
    expect(classifyStatus(500)).toBe("retryable");
    expect(classifyStatus(502)).toBe("retryable");
    expect(classifyStatus(503)).toBe("retryable");
    expect(classifyStatus(504)).toBe("retryable");
  });

  it("never retries 3xx redirects or other 4xx", () => {
    expect(classifyStatus(301)).toBe("non_retryable");
    expect(classifyStatus(302)).toBe("non_retryable");
    expect(classifyStatus(400)).toBe("non_retryable");
    expect(classifyStatus(401)).toBe("non_retryable");
    expect(classifyStatus(404)).toBe("non_retryable");
    expect(classifyStatus(410)).toBe("non_retryable");
  });
});

describe("backoff schedule", () => {
  const backoffCfg = { ...cfg, retrySchedule: [2, 4, 8, 16, 32], jitter: 0.2 };

  it("follows the schedule per attempt", () => {
    const noJitter = () => 0.5; // factor exactly 1
    expect(backoffDelayMs(backoffCfg, 1, noJitter)).toBe(2000);
    expect(backoffDelayMs(backoffCfg, 2, noJitter)).toBe(4000);
    expect(backoffDelayMs(backoffCfg, 3, noJitter)).toBe(8000);
    expect(backoffDelayMs(backoffCfg, 4, noJitter)).toBe(16000);
    expect(backoffDelayMs(backoffCfg, 5, noJitter)).toBe(32000);
  });

  it("caps at the last interval beyond the schedule", () => {
    const noJitter = () => 0.5;
    expect(backoffDelayMs(backoffCfg, 9, noJitter)).toBe(32000);
  });

  it("applies symmetric jitter within ±jitter/2", () => {
    const low = backoffDelayMs(backoffCfg, 1, () => 0); // factor 0.9
    const high = backoffDelayMs(backoffCfg, 1, () => 1); // factor 1.1
    expect(low).toBe(1800);
    expect(high).toBe(2200);
  });

  it("never goes below zero", () => {
    expect(backoffDelayMs(backoffCfg, 1, () => 0)).toBeGreaterThanOrEqual(0);
  });
});

describe("Retry-After parsing (RFC 9110)", () => {
  const cap = 60_000;
  const now = Date.parse("2026-12-23T12:00:00Z");

  it("parses delta-seconds", () => {
    expect(parseRetryAfter("30", cap, now)).toBe(30_000);
    expect(parseRetryAfter("0", cap, now)).toBe(0);
  });

  it("caps unbounded values", () => {
    expect(parseRetryAfter("999999", cap, now)).toBe(cap);
  });

  it("rejects negative and non-numeric junk", () => {
    expect(parseRetryAfter("-5", cap, now)).toBeNull();
    expect(parseRetryAfter("never", cap, now)).toBeNull();
    expect(parseRetryAfter(null, cap, now)).toBeNull();
  });

  it("parses HTTP-dates, capped and floored at zero", () => {
    const future = parseRetryAfter("Wed, 23 Dec 2026 12:00:30 GMT", cap, now);
    expect(future).toBe(30_000);
    const past = parseRetryAfter("Wed, 23 Dec 2026 11:00:00 GMT", cap, now);
    expect(past).toBe(0);
    const far = parseRetryAfter("Wed, 01 Jan 2027 00:00:00 GMT", cap, now);
    expect(far).toBe(cap);
  });
});
