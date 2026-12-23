# ARCHITECTURE

## Event lifecycle

```
Provider ──POST /ingest/:token──▶ Fastify
                                    │
                                    │ BEGIN
                                    │   INSERT events
                                    │   INSERT deliveries × matching
                                    │     active destinations
                                    │ COMMIT  ← the 202 follows this
                                    ▼
                              PostgreSQL ──(Neon, pooled)
                                    ▲
              DeliveryEngine.runSweep()
        (Vercel function invoked by QStash in the deploy;
         standalone polling worker in dev/tests/self-host)
                                    │
        claim: FOR UPDATE SKIP LOCKED, app-generated lease
        execute: real HTTP POST, timeout, redirect refusal,
                 response capped at 4KB
        record: attempt row + delivery state fenced by the lease
                                    ▼
                    delivered │ awaiting_retry ──▶ failed (terminal)
                                  (backoff + jitter)
```

## Data model

- `events` — the accepted payload, redacted headers, type/source, arrival.
- `deliveries` — one per (event, destination); status
  pending/in_flight/awaiting_retry/delivered/failed; `cycle` increments per
  manual replay; app-generated `lease_expires_at` fences completions.
- `attempts` — one row per HTTP request started; opened `in_progress`,
  updated with the observed outcome, marked `interrupted` by reclaim.
- `incidents` — episode boundaries per destination (opened_at, quiet_until,
  last failure/success). **Counts are derived from deliveries at read
  time, never stored**, so screens cannot disagree.
- `simulators` — playground behavior state the engine POSTs to over real
  HTTP; failures, delays and recovery are backend state, not timers.

## Crash recovery

Claims carry a lease; a completion transaction is fenced by the exact
lease value it was granted (generated in application code — a
Postgres-computed `now()+interval` carries microseconds a JS Date
round-trip truncates, silently breaking the fence). Expired leases are
reclaimed to `awaiting_retry` (or terminal `failed` on the final
attempt), with unobserved attempts marked `interrupted`. A late-arriving
HTTP outcome still records its own attempt row truthfully but cannot
overwrite the newer delivery state.

## Duplicate delivery semantics

At-least-once. If a destination processed the request but the worker
died before recording it, the delivery is retried and may arrive twice.
Consumers deduplicate on `undropped-delivery-id` (stable across retries
and replay cycles); `undropped-attempt-id` is unique per attempt. This
window is documented, tested (the crash-recovery suite demonstrates the
duplicate landing), and never claimed away.

## Replay

`failed`/`awaiting_retry` deliveries only; delivered deliveries are
never replayed. A replay starts a new `cycle` with a fresh attempt
budget; history is preserved. The UPDATE is fenced by its status
predicate, so concurrent replay requests produce exactly one cycle bump
and one truthful 409. Scoped episode replay touches only that
destination's failed deliveries.

## Incident grouping

Opened by the first retryable failure with none open; `recovering`
while retries succeed; `needs_intervention` once any delivery exhausts
its budget — and it stays there until those deliveries are delivered or
replayed, because resolution requires nothing unfinished AND nothing
terminal. Episodes are never merged: a post-resolution failure opens a
new episode.

## Destination isolation

Global concurrency (10) plus a per-destination cap; claims a saturated
destination cannot run are released immediately so healthy destinations
are never starved (tested under capacity pressure). Pausing holds a
destination's deliveries as `pending` — fan-out still creates them, so
nothing accepted during a pause is silently discarded.

## Production infrastructure

- **Vercel** (Hobby, Singapore) — the SPA plus one catch-all function
  dispatching every backend route through the same Fastify app the test
  suite exercises (`app.inject`), so deployed behavior cannot drift from
  tested behavior. Max duration 90s; the sweep self-limits to ~50s of
  work per invocation, and unfinished work simply stays in Postgres.
- **Neon PostgreSQL** (free, pooled) — durable storage; scales to zero
  after 5 idle minutes and resumes in ~500 ms; no inactivity pause, so
  the 14-day evaluation window survives idle periods. The app disables
  prepared statements (transaction-mode pooling) and serializes
  migrations with a session advisory lock.
- **Upstash QStash** (free) — the execution trigger: deduplicated
  immediate wake-ups on ingest, `notBefore` follow-ups at the earliest
  due time, and a 15-minute janitor schedule. Callbacks are
  authenticated with Upstash's Ed25519 JWT signature, body-hash pinned.
  Honest limitation: if Upstash is unavailable, **delivery** pauses
  (never acceptance — ingest still returns 202 with durable storage)
  and the janitor cannot bound that window because it is itself a
  QStash schedule. The standalone worker (Railway fallback) has no such
  window.

## Security boundaries

- `/ingest/:token` — public by design, rate-limited per IP, 256KB
  payload cap, credentials redacted before storage.
- `/simulators/:name` — the delivery target; posting to it harms
  nothing (it is the destination, not the control).
- `/api/*` — gated by the server-side demo access code (HttpOnly HMAC
  session cookie or `x-demo-code` header, constant-time compare) in the
  deployment; unauthenticated in local dev only.
- `/internal/sweep` — QStash-signature-authenticated only.
- SSRF: one validated DNS resolution per delivery attempt; the socket
  is pinned to the first validated address (no second unvalidated
  resolution, so the rebinding window does not exist); loopback,
  private, link-local, ULA and v4-mapped ranges rejected; redirects
  never followed; response reads capped.

## Scaling bottlenecks at 100× traffic

1. **Fan-out inserts in the ingest transaction** — one event × N
   destinations as N round trips; batch the inserts when N grows.
2. **Claim polling** — the index on `next_attempt_at` partial to
   claimable statuses holds to ~10⁵ due rows; beyond that, partition by
   due-time buckets or add a ready-queue table.
3. **Per-process concurrency caps** — multiple engine instances are
   safe (SKIP LOCKED + lease fences) but fairness is per-process; a
   DB-slot table would make caps global.
4. **Incident count derivation** — correlated subqueries over episode
   deliveries; at ~10⁵ deliveries per episode, materialize counts in
   the sweep instead of deriving on read.
