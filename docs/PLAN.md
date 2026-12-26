> **Early design notes, 23 December 2026.** This is a record of the build process. For the shipped behavior see [the README](../README.md), [architecture](../ARCHITECTURE.md) and [live checks](VERIFICATION.md).

# Execution plan

Effort budget: ~10–12 hours total. Each milestone ends with a hard stop for
review. Hours are estimates for execution including AI assistance.

| Milestone | Scope | Est. | Stop |
|---|---|---|---|
| 1. Discovery | Assignment digest, environment audit, competitive research, product thesis, architecture + hosting proposal, visual direction | ~1h | Approval of scope, architecture, hosting, visual direction |
| 2. Design | Design tokens, type system, brand mark, five screens with fixture data (clearly labeled), desktop + mobile layouts | ~1.5h | Visual review |
| 3. Core engineering | Schema + migrations, durable ingest (event + deliveries in one transaction), `runSweep()` engine with claim/lease/reclaim, worker driver (loop) + QStash driver (callback function), retry policy, attempt history, per-destination concurrency, the 10 critical tests on a real Postgres | ~3.5h | Architecture + test review |
| 4. Integration | Real data in all screens, incident grouping engine, playground (simulated destinations + 100-event batch), individual + bulk replay, fixture removal | ~2.5h | End-to-end review |
| 5. Craft + reliability | Browser-rendered visual audit at 1440/390px across 12 states, revisions, a11y pass, SSRF/security pass, mobile polish, before/after screenshots | ~2h | Final review |
| 6. Deployment + submission | Deploy to Vercel (SPA + functions) + Supabase (Postgres) + QStash (wake-ups), daily keep-alive cron, verify the public pipeline end to end, README/PRODUCT/ARCHITECTURE docs, submission checklist, honest incompleteness list | ~2h | Submitted |

Risk carried between milestones: visual polish (M5) depends on real data
existing (M4), so M2 screens are deliberately labeled fixtures — never
presented as final.
