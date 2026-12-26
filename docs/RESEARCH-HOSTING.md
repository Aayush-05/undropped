> **Early design notes, 23 December 2026.** This is a record of the build process. For the shipped behavior see [the README](../README.md), [architecture](../ARCHITECTURE.md) and [live checks](VERIFICATION.md).

# Research addendum — hosting verification (2026-12-23)

Verified via pricing comparisons and vendor pages checked Oct–Dec 2026.
Section 2 covers the serverless free-tier architecture evaluated per the
owner's direction.

| Platform | Free tier | Long-running worker | Postgres |
|---|---|---|---|
| Railway | One-time $5 trial (≤30 days); then $1/mo credit — covers ~100 MB held all month | Worker = a normal service without a public domain | One-click, private network |
| Render | Free web services only (spin down after 15 min idle) | **No free workers**; smallest paid worker $7/mo | Free Postgres **expires after 30 days** |
| Fly.io | No free tier for new orgs (2h machine trial) | Process groups, always-on machines (~$2.19–6.70/mo each) | Managed Postgres from ~$38/mo; self-hosted cheaper |

Conclusions:

- **[V]** There is no free way in 2026 to run a public, always-on webhook
  reliability demo with a persistent worker and durable Postgres. Free
  tiers exist only for request-scoped web services that spin down — which
  would make automatic retries stop while idle, i.e. a demo that fails at
  its one job.
- **[V]** Railway Hobby is the cheapest coherent option that runs the web
  service, worker and Postgres in one project with a private network
  (~$5–10/mo at demo scale). Render works at ~$13–20/mo with better
  dashboard clarity but coarser pricing steps. Fly.io is viable but more
  configuration for the same result.

Sources:
- https://www.devtoolreviews.com/reviews/fly-io-vs-render-vs-railway-docker-workers-2026 (checked 2026-12-08)
- https://ownkube.io/compare/railway-render-fly-io-free-tiers (checked 2026-12-03)
- https://pethost.dev/blog/railway-vs-render-vs-fly-io-pricing/ (checked 2026-10-25)
- https://kaviosoftware.com/blog/railway-vs-render-vs-fly-io (checked 2026-11-28)

## 2. Serverless free-tier verification (2026-12-23)

The assignment requires a live URL for 14 days. An always-on worker is an
implementation choice, not a requirement — what must not be compromised is
durability (Postgres as source of truth), retry correctness, and the
100-event burst test. All limits below are **[V]** verified against vendor
pages on 2026-12-23.

### Vercel Hobby (host for SPA + functions)
- **[V]** Fluid compute: function duration default **and** max = 300s on
  Hobby (raised Dec 2026). Memory/CPU: 1 vCPU / 2 GB.
- **[V]** 1M function invocations/mo, 4 CPU-hours of *active* CPU/mo, 360
  GB-hrs provisioned memory/mo included. I/O wait does not consume active
  CPU — our functions are Postgres/HTTP-bound.
- **[V]** Cron Jobs on Hobby: **daily granularity only** (finer expressions
  fail deployment; invoked within the scheduled hour). So Vercel Cron alone
  cannot drive a retry loop — used only as a daily keep-alive.
  https://vercel.com/docs/functions/configuring-functions/duration ,
  https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing ,
  https://vercel.com/docs/limits

### Supabase Free (Postgres)
- **[V]** 500 MB database, 2 active projects, 5 GB egress.
- **[V]** **Pause policy:** free projects pause after ~7 days of low
  *database* activity. "A few user requests to the database each day over
  the previous week is typically enough", but "isn't a guarantee" — one
  developer reported a keep-alive doing 87 trivial calls over 4 weeks and
  still received a pause warning. Warning email arrives ~a week before the
  pause; restore is a dashboard click, available for 1 year.
  https://supabase.com/docs/guides/platform/free-project-pausing ,
  https://supabase.com/kb/faqs/platform-free-project-pausing
- Implication: the daily keep-alive must run a **real SELECT** through the
  API, and evaluator traffic itself is the primary defense. Residual risk
  documented in the README.

### Upstash QStash Free (wake-up transport)
- **[V]** 1,000 messages/day, 1 MB/message, delays (`notBefore`) up to 7
  days, 10 active schedules (1-minute resolution), 15-min max HTTP
  response duration, 3-day DLQ/log retention. Every delivery attempt counts
  as a message; limits are soft on brief spikes.
- **[V]** Every QStash callback is signed; the endpoint can reject anything
  unsigned. QStash retries its own callbacks (3 retries, ~12s backoff) —
  free redundancy on the wake-up path.
  https://upstash.com/pricing/qstash
- Quota math for our wake-up-per-sweep design: one 100-event burst with one
  failing destination ≈ 5–15 sweep messages (ingest wake-up + ~5 retry
  waves + self-chain), plus a 15-min heartbeat schedule (96/day). Heavy
  evaluation days stay well under the cap; ingest wake-ups coalesce via
  QStash deduplication.

### Alternatives evaluated and not chosen
- **[V] Trigger.dev Free:** $0, $5 compute credits/mo, 20 concurrent runs,
  10 schedules, 1-day log retention, no card required — but third-party
  reviews report free credits locked pending card verification and cite a
  November 2026 security incident; deeper SDK coupling in core code paths.
  QStash keeps the delivery engine in our code and couples only a plain
  HTTP wake-up. https://trigger.dev/pricing , https://trigger.dev/docs/limits
- **[V] Vercel Queues (public beta, on all plans):** 1M API ops/mo on
  Hobby, delayed delivery ≤ 7 days — quota headroom is excellent, but it is
  a Feb 2026 beta (`experimentalTriggers`, API "may change before general
  availability"), and it lacks native recurring schedules (the heartbeat
  would need a self-perpetuating message chain). Beta churn risk over a
  14-day live window outweighs the extra vendor cost of QStash.
  https://vercel.com/docs/queues/pricing ,
  https://vercel.com/changelog/vercel-queues-now-in-public-beta

## 3. Decision

**Primary: Vercel Hobby + Supabase Free + QStash Free** (the owner's
stated preference order: free when reliability is not compromised).

- All reliability logic (claiming, leases, retry policy, attempt history,
  incident bookkeeping) is ours, over Postgres. QStash is *only* a wake-up
  bell: ingest → immediate sweep callback; each sweep schedules the next
  `notBefore` wake-up at the earliest `next_attempt_at`; a 15-minute
  recurring QStash schedule is the janitor/heartbeat; a daily Vercel cron
  runs a real SELECT as the Supabase keep-alive.
- Failure isolation and burst behavior are unaffected: the sweep claims
  with `FOR UPDATE SKIP LOCKED`, so parallel function invocations are safe,
  and worst-case 300 deliveries at 5s timeouts fit inside a 300s function.
- The delivery engine is transport-agnostic by design: the same
  `runSweep()` core runs under (a) the standalone worker process for local
  dev, tests, and self-hosting — satisfying the assignment's separate
  worker — and (b) the QStash-callback function in production.
- **Fallback, zero code changes: Railway Hobby** (~$5–10/mo) runs the
  worker process + Postgres if the free tier proves fragile in practice.

Residual risks, disclosed rather than hidden: Supabase's pause heuristic is
not contractual even with daily activity (mitigated by warning emails + a
1-year restore window); a lost QStash wake-up delays a retry by up to the
heartbeat interval (15 min) — precision timing comes from per-sweep
`notBefore` wake-ups, the heartbeat is only the correctness floor.

Comparison against Railway: Railway is operationally simpler (one project,
no quota math, no pause risk) at ~$5–10/mo; the free tier is more complex
(4 systems) but satisfies the assignment criteria, costs $0, and keeps the
same durability guarantees because Postgres — not any of the three vendors
— is the source of truth.
