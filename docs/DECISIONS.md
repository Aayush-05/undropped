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
  real local HTTP servers, no DB mocks. 49 tests green. *Implemented.*
