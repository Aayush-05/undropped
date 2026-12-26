> **Early design notes, 23 December 2026.** This is a record of the build process. For the shipped behavior see [the README](../README.md), [architecture](../ARCHITECTURE.md) and [live checks](VERIFICATION.md).

# Backlog

Minor refinements approved for later work — none block a milestone.

## Resolved in Milestone 4

- **[ui] Destinations navigation label truncates visibly at 320px.** —
  Bottom-nav labels drop to 9px below 360px; fits at 320. DONE.
- **[ui] Reassess max content width on ultra-wide displays.** — App
  content widened from `max-w-6xl` to `max-w-7xl` (1280px), preserving
  readable line lengths on 1920px+ screens. DONE.
- **[copy] Retry exhaustion is per delivery, not per destination.** —
  Incident copy now reads "Each of these N deliveries exhausted its
  retry budget"; destination-level phrasing removed. DONE.
- **[copy] Error-state messaging must not overstate durability.** —
  Error states now say events accepted before the failure "remain
  stored, and delivery attempts continue in the worker independently of
  this view" — scoped to what is verified, no blanket zero-loss claims.
  DONE.

## Remaining

- **[infra] Multi-process destination concurrency.** Per-destination
  caps and ingest rate limits are per-process (claiming itself is
  cross-process safe). Documented in README known limitations.
