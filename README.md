# undropped

**Every event accounted for.**

**Live demo:** https://undropped.vercel.app — access code shared separately with the submission

Webhook reliability and recovery infrastructure for engineering teams. External
providers (Stripe, Shopify, GitHub, anything) POST events to unique ingestion
endpoints. undropped persists every accepted event in the same transaction that
creates its per-destination delivery jobs, then delivers asynchronously with
bounded exponential backoff, per-destination concurrency limits and full
attempt history. Failures group into destination-scoped incidents so recovery
is a decision, not an investigation.

> **Delivery semantics: at-least-once.** Not exactly-once. If a
> destination processes a request but the worker dies before recording
> the response, the delivery is retried and may arrive twice. Every
> request carries `undropped-event-id`, `undropped-delivery-id` (stable
> across retries and replay cycles) and `undropped-attempt-id`
> (unique per attempt) — consumers should deduplicate on the delivery id.
> Durable **acceptance** (the event is stored before the 202) is a
> different guarantee from successful **delivery**; undropped claims the
> former absolutely and the latter at-least-once.

## Status

- Milestone 1 (discovery) ✅ — `docs/RESEARCH.md`, hosting verified.
- Milestone 2 (design) ✅ — design system + five screens; `docs/DESIGN.md`.
- Milestone 3 (core engineering) ✅ — durable ingestion, delivery engine
  with claim/lease/reclaim, retry policy, SSRF guards; tests against real
  PostgreSQL.
- Milestone 4 (integration) ✅ — all five screens live against the real
  engine; incident episodes; playground wired to the real pipeline;
  scoped replay with confirmation; live polling with stale-state
  handling. Fixture preview is dev-only (`VITE_ENABLE_FIXTURES=1`).
- Milestone 5 (craft and reliability) ✅ — pause/resume without discard,
  concurrent-replay and ingest-atomicity regressions, redirect
  rejection, accessibility/responsive audit at 320–1920px, deployment
  readiness analysis (`docs/DEPLOYMENT.md`).
- Milestone 6 (deployment and submission) ✅ — deployed to Vercel
  (Singapore) + Neon PostgreSQL (Singapore, pooled) + QStash EU
  (Frankfurt). Live at https://undropped.vercel.app with server-side
  access code authentication. Full deployed-stack lifecycle verified.

## Repository layout

```
server/        Fastify HTTP server + delivery engine + worker + tests
  src/
    http/        ingest routes, admin API
    engine/      sweep (claim/lease/reclaim), deliver, retry, ssrf
    db/          postgres.js client, migrations runner, uuidv7
  migrations/    SQL schema
  test/          integration suite (real Postgres + real HTTP servers)
web/            React + Vite + Tailwind SPA (fixture UI until M4)
docs/           research, decisions, design system, plan
```

## Local setup

Requirements: Node ≥ 20, PostgreSQL ≥ 14 (Homebrew works:
`brew services start postgresql@16`).

```bash
npm install

# Databases (dev + test)
createdb undropped_dev
createdb undropped_test

# Schema — deploy order is always SQL → server/worker → app
npm run migrate --workspace server

# Server + worker (two processes by design — use two terminals)
npm run build --workspace server
npm run dev --workspace server          # terminal 1: http://localhost:8787
npm run dev:worker --workspace server   # terminal 2: delivery engine loop

# Web app (terminal 3) — proxies /api to :8787
npm run dev --workspace web
```

Environment variables: see `server/.env.example`. Everything is tunable
(retry schedule, timeouts, concurrency, lease, limits). The demo retry
schedule (2s…32s, 6 attempts, exhaustion ≈ 62s) is intentionally fast so
failure states are observable; production recommendations are in the
table below.

### Retry schedule: demo vs production

| | Demo (default) | Production recommendation |
|---|---|---|
| Backoff | 2, 4, 8, 16, 32s ±20% jitter | 5m, 30m, 2h, 5h, 10h, 10h (Svix-class) |
| Max attempts | 6 | 8 |
| `Retry-After` honored | capped at 60s | capped at 7 days |
| Terminal | `failed` ≈ 62s after arrival | `failed` ≈ 27h after arrival |

### Try it

```bash
TOKEN=$(psql -d undropped_dev -tAc \
  "INSERT INTO ingest_endpoints (id, token, name) \
   VALUES (gen_random_uuid(), 'ep_demo', 'demo') RETURNING token")

curl -X POST localhost:8787/api/destinations \
  -H 'content-type: application/json' \
  -d '{"name":"orders","url":"https://your-service.example/webhook"}'

curl -X POST localhost:8787/ingest/$TOKEN \
  -H 'content-type: application/json' \
  -d '{"type":"order.created","amount":4200}'
```

## Reliability guarantees (established by tests, not claims)

`npm test` runs 68 tests against real PostgreSQL and real local HTTP
destination servers — no database mocks. The integration suite verifies:

1. 100 events accepted in parallel are durably stored within 10s.
2. A failing destination never blocks a healthy one for the same event.
3. Failed deliveries retry automatically with backoff.
4. A recovered destination receives its queued deliveries.
5. Exhausted deliveries enter terminal `failed` and never retry again.
6. Manual replay works for one and many eligible deliveries, as a new
   retry cycle with preserved history.
7. Interrupted workers are recovered: expired claims are reclaimed,
   unobserved attempts are marked `interrupted`, late completions are
   fenced out by the lease.
8. Slow destinations do not block unrelated deliveries (per-destination
   concurrency, deferred claims released).
9. Attempt history matches the requests the destination actually
   received, with stable delivery ids and unique attempt ids.
10. Unsafe destination configuration (loopback, private, link-local,
    ULA, unresolvable, non-http, credentialed URLs) is rejected, at
    validation time and again at request time.

## Validation

```bash
npm run lint        # eslint (typescript-eslint + react-hooks)
npm run typecheck   # both workspaces
npm run build       # both workspaces (production)
npm test            # web fixture tests + server integration suite
```

Tests require `undropped_test` and a running local PostgreSQL; the suite
creates the database and applies migrations automatically.

## Known limitations (honest)

- **Deployment execution model:** the demo runs the sweep via
  QStash-triggered invocations; provider unavailability pauses
  deliveries (never acceptance — ingest still returns 202 with
  durable storage). Full analysis and required M6 tests:
  `docs/DEPLOYMENT.md`.
- **Per-process rate limiting and per-process destination concurrency.**
  Multiple worker processes each enforce their own limits. The claim
  protocol still prevents double-delivery across processes; only the
  fairness caps are per-process.
- **Admin API is unauthenticated in local dev.** The deployed demo is
  protected by a server-side access code (`DEMO_ACCESS_CODE` env var);
  self-hosters should put it behind their own auth.
- **In-memory event-type routing:** destinations are filtered in the
  ingest process (a handful of rows); fine at this scale, not a
  subscription engine.
- **SSRF guard:** validation-time + request-time DNS resolution with
  redirect refusal. The residual rebinding window is the request itself.
  The deployed demo additionally restricts destinations to simulated
  endpoints.
  The deployed demo additionally restricts destinations to simulated
  endpoints.
- **Duplicate ingestion is not deduplicated** (two identical POSTs are
  two events, by design — matching provider behavior). Consumers
  deduplicate deliveries on `undropped-delivery-id`.

## License

All rights reserved (private repository).
