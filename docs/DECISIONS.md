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
- **D8 — 2026-12-23 — Deployment target: pending owner approval.** No free
  tier in 2026 runs a long-lived worker + persistent Postgres (verified,
  docs/RESEARCH.md §7). Railway Hobby (~$5–10/mo, web + worker + Postgres in
  one private-network project) recommended. *Pending decision.*
