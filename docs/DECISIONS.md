> **Early design notes, 23 December 2026.** This is a record of the build process. For the shipped behavior see [the README](../README.md), [architecture](../ARCHITECTURE.md) and [live checks](VERIFICATION.md).

# Decision log

Lightweight, append-only. Format: **ID — date — decision — rationale —
status.** Decisions marked *proposed* await Milestone 1 approval; nothing is
implemented before then.

- **D1 — 2026-12-23 — Private GitHub repository `undropped`, conventional
  commits.** Required by the assignment brief; `gh` was authenticated.
  *Done.*
- **D2 — 2026-12-23 — Stack: TypeScript monorepo.** Node + Fastify HTTP
  server, PostgreSQL via `postgres.js`, a separate long-running Node worker
  process, React + Vite + Tailwind v4 SPA, no ORM (raw SQL + tiny migration
  runner), Zod validation, Vitest tests against a real Postgres.
  Rationale: the simplest architecture that gives durable acceptance and
  reliable async delivery; matches the assignment's stated candidate.
  *Proposed.*
- **D3 — 2026-12-23 — One ingest endpoint → all active destinations, with an
  optional per-destination event-type filter.** A full subscription/routing
  engine is overengineering for this scope; a prefix filter demonstrates
  independent destination state cheaply. *Proposed.*
- **D4 — 2026-12-23 — Differentiating feature: incident grouping.** Validated
  against research (docs/RESEARCH.md §4): per-delivery lists are the status
  quo; Convoy dead-endpoints and Hookdeck issues are the closest analogues,
  neither frames episodes with recovery progress or scoped bulk replay.
  Alternatives considered and rejected: destination circuit-breaking with
  discard (contradicts the product promise), attempt payload diffing
  (niche), alerting integrations (boilerplate), ordering guarantees
  (dishonest). *Proposed.*
- **D5 — 2026-12-23 — Delivery semantics: at-least-once, documented crash
  window, stable idempotency identifiers.** Every delivery POST carries
  `undropped-event-id`, `undropped-delivery-id` (stable across retries and
  replays of the same delivery), and `undropped-attempt-id` (unique per
  attempt). *Proposed.*
- **D6 — 2026-12-23 — Demo retry schedule faster than production
  recommendation.** Demo: 5 retries per delivery (6 attempts total) at
  2s/4s/8s/16s/32s with ±20% jitter; terminal after roughly one minute, so
  exhaustion is observable. Production recommendation (documented, not
  defaulted): Svix-class schedule over ~24h+. The difference is disclosed in
  the UI and README. *Proposed.*
- **D7 — 2026-12-23 — Public demo protection.** In deployed demo mode,
  destination URLs are restricted to the app's own simulated destinations
  (approved allowlist); arbitrary outbound HTTP is a documented
  self-hosted-only capability behind full SSRF guards (private/link-local
  ranges blocked at resolution time, redirects not followed, size caps,
  per-IP ingest rate limits, demo access code for the dashboard). *Proposed.*
- **D8 — 2026-12-23 — Deployment: free-tier serverless primary, Railway as
  documented fallback.** Owner's rule: prefer free if acceptance criteria
  hold without compromising reliability; assignment needs a live URL for
  14 days. Verified limits (docs/RESEARCH-HOSTING.md §2): Vercel Hobby
  (300s Fluid functions), Supabase Free (500 MB Postgres, 7-day pause
  policy), QStash Free (1,000 wake-ups/day, signed callbacks, 7-day
  delays, recurring schedules). Trigger.dev and Vercel Queues evaluated
  and not chosen (coupling / beta churn). *Decided.*
- **D9 — 2026-12-23 — Transport-agnostic delivery engine.** A single
  `runSweep()` core (claim due deliveries, execute with per-destination
  fairness, record attempts, schedule next wake-up) with two drivers: the
  standalone worker process (local dev, tests, self-host, Railway
  fallback) and the QStash-callback function (production). Postgres is
  the only source of truth in both. *Decided.*
- **D10 — 2026-12-23 — QStash is a wake-up bell, never the delivery
  engine.** The product's own delivery, retry, and attempt logic is ours;
  we do not delegate to an existing webhook platform. *Decided.*

## 2026-12-23 — Milestone 3: core engineering

- **D11 — Postgres as the job store; leases generated in application
  code.** `FOR UPDATE SKIP LOCKED` claims with a `lease_expires_at`
  fence. The lease timestamp is computed in JS and stored exactly — a
  Postgres-computed `now()+interval` carries microsecond precision a JS
  Date round-trip truncates, which silently breaks the fence (found by
  the tests, fixed at the root). *Implemented.*
- **D12 — Attempt rows open at claim, close on observation.** Each
  attempt is inserted `in_progress` when the request starts, updated with
  the observed outcome, and marked `interrupted` by reclaim if the worker
  died mid-request. Attempt counts count *starts*; the unobserved crash
  case is visible as `interrupted`, never silently missing. *Implemented.*
- **D13 — Replay is a new cycle.** Manual replay (single or scoped bulk)
  moves eligible deliveries (`failed`/`awaiting_retry` only — never
  delivered) back to `pending` with `cycle+1`, `attempt_count=0`, full
  history preserved in `attempts`. *Implemented.*
- **D14 — Terminal failure.** Retryable failures back off 2/4/8/16/32s ±20%
  (demo); after 6 attempts the delivery is `failed` with
  `Retries exhausted — …` and never retries again until replayed.
  Non-retryable responses (other 4xx, 3xx — redirects are never followed)
  fail immediately. `Retry-After` honored, capped. *Implemented.*
- **D15 — SSRF posture.** Validation-time DNS+range checks, request-time
  re-resolution, `redirect: "error"`, per-IP ingest rate limiting, 256KB
  payload cap, 4KB response cap, header redaction at ingest, sensitive
  destination headers masked on read. `ALLOW_PRIVATE_DESTINATION_HOSTS`
  exists only for local dev/tests. *Implemented.*
- **D16 — Known limitations, documented rather than hidden:** per-process
  rate/concurrency limits, unauthenticated admin API in dev (M6 adds the
  demo access code), ingest fan-out resolved in-process, residual DNS
  rebinding window, no ingest-level deduplication. *Documented.*
- **D17 — Test contract.** The ten required behaviors plus duplicates,
  concurrent engines, lease expiry with late completion, rate limiting,
  payload caps and header redaction — all against real PostgreSQL and
  real local HTTP servers, no DB mocks. 49 tests green at M3 close.
  *Implemented.*

## 2026-12-24 — Milestone 4: integration

- **D18 — Incidents are engine-transactional; counts are derived.**
  Episode bookkeeping (open on first retryable failure, escalate on
  exhaustion, quiet-close in the sweep) runs inside the same database
  transaction as the delivery outcome. Counts are always derived from
  deliveries at read time — never stored — so screens cannot disagree.
  One open episode per destination; a later failure opens a new one;
  episodes are never merged. *Implemented.*
- **D19 — Terminal failures keep an episode in needs_intervention.**
  Found during live end-to-end verification: episodes were auto-resolving
  while failed deliveries still awaited replay, erasing the
  intervention signal. Resolution now also requires no terminal-failed
  deliveries. *Fixed with regression coverage.*
- **D20 — SSRF hardening went transport-level.** The delivery client now
  dials through a custom validated `lookup`: one DNS resolution, every
  address range-checked, the socket pinned to the first validated
  address — there is no second, unvalidated resolution, so the rebinding
  window does not exist. Handles both callback forms node uses
  (`all:true` array form included — caught live when `localhost`
  resolved via IPv6). *Implemented, unit + integration covered.*
- **D21 — Playground traffic is type-isolated.** Simulator destinations
  filter on `playground.*` event types, so the test bench exercises the
  real pipeline without mixing into real destinations. Simulator modes
  are database state; failures, delays and recovery are real HTTP.
  *Implemented.*
- **D22 — Live sync is visibility-aware polling, 3s.** No overlapping
  requests, no push infrastructure. Failed refreshes keep the last
  known data and mark it stale (banner + retry action) instead of
  flashing an error over a working screen; cold failures show the
  designed error state. *Implemented, verified live.*
- **D23 — Fixture data is dev-only.** The fixture switcher renders only
  with `VITE_ENABLE_FIXTURES=1` and is labeled "(dev only)"; the normal
  build always reads the real backend. *Implemented.*

## 2026-12-24 — Milestone 5: craft and reliability

- **D24 — Pausing never discards.** Found in audit: the ingest fan-out
  excluded paused destinations, so events accepted during a pause would
  never reach them. Fan-out now creates pending deliveries for paused
  destinations too; the claim query's pause gate holds them until
  resume. Nothing is invisible — the pending delivery shows in the UI
  the whole time. *Fixed, regression-tested.*
- **D25 — Concurrent replay is single-cycle by construction.** The
  replay UPDATE is fenced by `status IN ('failed','awaiting_retry')`;
  racing requests produce exactly one cycle bump and one 409.
  *Regression-tested.*
- **D26 — Ingest atomicity proven, not asserted.** A trigger-based test
  forces a mid-transaction fan-out failure and verifies the event row
  rolls back with it — no acknowledged-but-unpersisted event is
  possible. *Tested.*
- **D27 — Redirect rejection verified end-to-end.** A 302-responding
  destination produces exactly one attempt, terminal, never followed —
  the SSRF-safe posture. *Tested.*
- **D28 — Deployment readiness documented, not assumed.**
  `docs/DEPLOYMENT.md` maps each local guarantee to the QStash-triggered
  production model, names the residual risk (scheduling-provider
  unavailability pauses delivery, never acceptance), and lists the six
  integration tests M6 must run against the deployed stack.
