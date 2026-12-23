# Deployment readiness (M5 audit)

The local guarantees were established against the standalone polling
worker. The approved production execution model (M1 decision D8/D9) is
the same engine core invoked by a QStash-triggered function on Vercel,
with PostgreSQL on Supabase. This document maps every guarantee to that
model and lists the M6 integration tests that must actually run before
the reliability claims carry over.

## The two execution models

| Concern | Standalone worker (local/self-host/Railway) | QStash-triggered function (demo deploy) |
|---|---|---|
| Due-work discovery | `runSweep()` polls every 250ms | QStash calls `/internal/sweep` — immediately after ingest (coalesced wake-up), with `notBefore` for each next-attempt time, plus a 15-minute recurring schedule as a janitor |
| Retry scheduling | Claim query reads `next_attempt_at <= now()` each poll | The sweep's completion transaction computes `next_attempt_at`; the worker-side driver then publishes a QStash wake-up at the earliest due time |
| Duplicate invocation | N/A (single loop) | Harmless: `FOR UPDATE SKIP LOCKED` claims, lease-fenced completions. A duplicated callback finds nothing due or loses the claim race — verified by the concurrent-engines test |
| Missed invocation | Next poll covers it | The 15-minute janitor schedule bounds staleness; each sweep also schedules precise follow-ups |
| Expired claims | Reclaim runs in every sweep | Reclaim runs in every sweep — janitor guarantees it runs at least every 15 minutes even if precise wake-ups are lost |
| Execution limits | None (long-running process) | Vercel Hobby caps functions at 300s (verified 2026-12). Slowest attempt = destination timeout 5s; a batch of 50 concurrent-10 worst-case ≈ 30s per wave. The sweep self-limits its batch to remaining global capacity, and unfinished work is simply re-claimed — the function terminating mid-wave is equivalent to a worker crash, which the lease-reclaim path already covers |
| Pending work after termination | Process restart resumes from Postgres | Identical: nothing accepted lives outside Postgres; the next invocation claims whatever is due |
| Scheduling provider down | N/A | Degradation is bounded and disclosed: precise wake-ups stop; the worker-less system still accepts and stores events (202s continue; durability of acceptance is untouched); deliveries resume when the provider recovers, worst-case delayed by the janitor cadence. This is the honest residual risk of the free-tier model — the Railway fallback (run the worker) has no such window |

## Guarantees that carry over unchanged

Because every state transition happens in PostgreSQL transactions
(claim, completion, reclaim, incident bookkeeping), the execution
trigger is just "when does the sweep run". The M3/M4/M5 test suite
validates the sweep against the same schema the deployment uses.
Specifically: accepted-before-acknowledged ingestion, lease-fenced
completions, stale-claim recovery, attempt history truthfulness,
episode accounting, scoped replay, and SSRF transport pinning are all
engine-level and transport-independent.

## Required M6 integration tests (must run against the deployed stack)

1. **Public ingest → durable record:** POST to the deployed ingest URL,
   then read the event through the public API — proves the demo DB is
   wired to the ingest path.
2. **Wake-up latency:** a failing playground simulator delivery retries
   within 2× its scheduled backoff (proves QStash wake-ups fire).
3. **Janitor reclaim:** verify the recurring schedule runs by observing
   `reclaimed > 0` handling after a forced-stale claim, or an
   eventually-delivered pending delivery with wake-ups disabled.
4. **Function time budget:** a 100-event playground burst drains to
   completion through repeated 300s-bounded invocations.
5. **SSRF posture on the deploy:** attempt to add a private-URL
   destination through the public API — must be rejected with
   `ALLOW_PRIVATE_DESTINATION_HOSTS` unset (false).
6. **Access control:** the admin API rejects unauthenticated access once
   the demo access code middleware is in place.

## Unresolved deployment risks (honest)

- **Scheduling provider as a dependency.** QStash unavailability pauses
  *delivery* but not *acceptance*. Disclosed, bounded by the janitor.
- **Per-process limits.** A function instance enforces its own
  concurrency caps; overlapping invocations are safe but the caps are
  per-instance (same as the multi-worker caveat, documented).
- **Vercel Hobby plan terms** restrict commercial use — acceptable for
  an evaluation demo, not a production deployment.
- **Supabase free-tier pause** (7-day inactivity heuristic) — mitigated
  by the daily keep-alive cron planned in M6; not contractual, disclosed
  in the README.
