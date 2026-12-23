# AI prompts

A dated log of the meaningful prompts that drove AI-assisted work, so the
assessment can reconstruct how the product was made. Entries are appended
after the work happens — never written in advance, never invented.

---

## 2026-12-23 — Milestone 1: Discovery

**Prompt 001 (human).** The full project directive: assignment digest,
operating rules, product thesis, research requirements, scope, design
manifesto, IA, engineering + testing requirements, milestones. The directive
instructed: confirm understanding, inspect the environment, init the project
and Git repository, conduct the research, propose product concept,
architecture, hosting strategy, visual direction and milestone plan, then
stop for approval.

**Prompt 002 (AI-initiated, execution).** "Inspect the available development
environment." → shell inspection of the workspace, Node/npm/git versions,
Docker, Postgres, and GitHub CLI auth; recorded in the session.

**Prompt 003 (AI-initiated, research).** Directed web research against public
documentation: Hookdeck, Convoy, Svix, Stripe, Shopify, GitHub, Webhook.site,
and 2026 hosting pricing verification. Results with source URLs recorded in
`docs/RESEARCH.md` and `docs/RESEARCH-HOSTING.md`. Findings marked [V] are
verified against cited sources; [H] hypotheses are explicitly labeled.

**Prompt 004 (AI-initiated, synthesis).** Synthesize research into a product
concept, IA, architecture, and visual direction; present for approval with
open decisions. → Milestone 1 review presented to the owner.

**Prompt 005 (human).** Before committing to paid hosting, evaluate a
free-tier architecture: Vercel + Supabase PostgreSQL + Trigger.dev or
Upstash QStash for durable asynchronous execution; an always-on worker is an
implementation choice, not a requirement; verify current official free-tier
limits, retry scheduling, concurrency, timeouts, durability, cold starts,
and the 100-event burst test; build the core reliability logic ourselves
rather than delegating to an existing webhook platform; compare against
Railway on reliability, complexity, cost, deployment effort; prefer free if
all acceptance criteria are met without compromising reliability, otherwise
Railway Hobby; local-only submission is not acceptable (the assignment
requires a live URL for 14 days).

**Prompt 006 (AI-initiated, research).** Directed verification of Vercel
Hobby limits (Fluid 300s functions, daily-only cron, 4 active CPU-hrs/mo),
Supabase Free pause policy (7-day activity heuristic, not contractual),
QStash Free (1,000 messages/day, signed callbacks, notBefore delays,
schedules), Trigger.dev Free ($5 credits, 20 concurrent runs, 1-day logs,
reported credit lock + Nov 2026 security incident), and Vercel Queues
public beta (1M ops/mo, experimentalTriggers, no native schedules).
→ Decision: Vercel + Supabase + QStash primary, Railway zero-code-change
fallback, transport-agnostic `runSweep()` engine (D8–D10).

## 2026-12-23 — Milestone 2: Design

**Prompt 007 (human, from the original directive).** Establish visual
direction, define design tokens, map user journeys, design the primary
screens, implement a reviewable initial interface with clearly identified
fixture data, then stop for visual review.

**Prompt 008 (AI-initiated, visual QA).** "The first generated interface is
a draft." Rendered every screen in a real browser at 1440px and 390px via
an iframe capture harness (`web/public/preview.html`) and audited the DOM
programmatically — this AI session cannot read images, so the pixel-level
review is the human's at the milestone stop, while the structural audit is
automated. Found and fixed: (1) mobile horizontal overflow on Events and
Playground caused by `min-width: auto` grid/flex items containing
`truncate` (nowrap) content — fixed with `min-w-0` on every shrinkable
item; (2) the Chromium fieldset intrinsic-sizing bug — replaced
`fieldset/legend` with a `role="group"` block; (3) refined the audit
heuristic to skip inline elements visually clipped by `overflow: hidden`
ancestors (geometric rect extends, paint does not). Re-audit: zero
unclipped overflow across 10 screen/viewport combinations. 15 screenshots
preserved in `docs/screenshots/m2/`.

## 2026-12-23 — Milestone 2 refinement pass

**Prompt 009 (human, review verdict).** IA and product direction approved;
visual execution not approved — "it feels like a generic internal
administration tool." Six-point refinement brief: visual hierarchy with a
dominant focal point per page; refined identity with the brand accent
clearly distinguished from warning color; page-specific improvements
(Incidents as the signature experience, Playground as a test
environment); mobile hardening at 320/375/390/430; data consistency
(inconsistent totals, contradictory healthy-state counts, a final retry
attempt falsely claiming another is scheduled, events-vs-deliveries
conflation, derived-not-hardcoded fixtures); a quality gate with
before/after screenshots and PRODUCT.md design rationale. Timebox
60–90 minutes, no scope expansion.

**Prompt 010 (AI-initiated, refinement execution).** Executed the brief:
warn token moved to a yellower `#a16207`; a complete fixture-derivation
layer (`src/fixtures/derive.ts`) so every displayed metric computes from
one event dataset; Overview reworked around a sentence-level status
headline with incidents above statistics; Incidents reworked into
report-style blocks with large tabular stats and scoped-replay captions;
attempt history as an aligned table with truthful terminal wording;
Playground reframed as a test bench with honest fixture feedback;
designed loading and error preview states. Automated re-audit: overflow
clean at 320/375/390/430/1440; contrast audit failed tertiary ink
(`#857f78`, 3.6–4.0:1) — darkened to `#6d6862`, re-audit clean at ≥4.5:1.
20 after-screenshots preserved in `docs/screenshots/m2-refined/` (before
set retained in `docs/screenshots/m2/`); decisions and rationale recorded
in `docs/DESIGN.md` for PRODUCT.md.

## 2026-12-23 — Milestone 2 close-out

**Prompt 013 (human).** Milestone 2 approved after visual review; design
system frozen; four minor items recorded in `docs/BACKLOG.md` (320px
Destinations label, ultra-wide max width, per-delivery exhaustion copy,
error-state durability wording). Proceed to Milestone 3 with engineering
correctness prioritized over speed; all critical guarantees via
executable integration tests against real PostgreSQL; linting added;
Git discipline maintained; stop after the milestone.

## 2026-12-23 — Milestone 3: core engineering

**Prompt 014 (AI-initiated, implementation).** Built `server/`: Fastify
ingest + admin API, a transport-agnostic `DeliveryEngine` (claim with
`FOR UPDATE SKIP LOCKED`, app-generated leases, deferred-claim release,
reclaim of expired claims, per-destination + global concurrency), the
delivery client (timeouts, redirect refusal, capped response reads,
idempotency headers), the retry policy (backoff, classification,
Retry-After), SSRF guards (validation-time + request-time resolution,
range checks), migrations, uuidv7 ids, and the standalone worker loop.

**Prompt 015 (AI-initiated, verification-first debugging).** The
integration suite (real PostgreSQL, real local HTTP destinations, no DB
mocks) found three genuine engine defects before they could ship:
(1) lease-fence precision loss — a `now()`-based lease carries
microseconds a JS Date round-trips to milliseconds, so every completion
silently "lost the race"; leases are now generated in application code
and stored exactly; (2) jsonb columns arrive as strings from
postgres.js — the engine was double-encoding payloads (caught by the
attempt-history test asserting the destination's received body);
(3) an invalid `IN (array)` in bulk replay. Lint caught a real
rules-of-hooks violation in the mobile nav. All fixed at the root,
pinned by tests: 49/49 green (40 server integration/policy/ssrf + 9 web
fixture regression).

**Prompt 016 (AI-initiated, live integration verification).** Drove the
complete product lifecycle on the running stack — 100-event burst →
isolation (sim-ok delivered while sim-fail/sim-slow degraded) →
exhaustion → two needs_intervention episodes → recovery via backend
simulator state → scoped episode replay (100 + 100) → full drain →
quiet-period resolution with preserved history. Live verification found
three real integration defects, each fixed at the root with regression
coverage: (1) resolved-episode counts froze before post-replay
recovery; (2) `/api/incidents` returned an array where the page expected
{active, resolved} (and destination health lost sensitive-header
masking in the move — restored, test asserts it); (3) episodes
auto-resolved while failed deliveries awaited replay (D19) — the
intervention signal must persist until replayed deliveries succeed.
Also verified: mid-session network loss keeps last-known data with a
stale banner (fetch broken in-page), cold failure shows the designed
error state, and `localhost`→IPv6 resolution exposed the `all:true`
lookup callback form (D20). Final: lint clean, typecheck clean, 62/62
tests (9 web + 53 server), 17 real-data screenshots in
`docs/screenshots/m4/`.

## 2026-12-24 — Milestone 5: craft and reliability

**Prompt 017 (human).** Craft and reliability pass, timeboxed: real-data
visual audit (disclose the no-image-reading limitation explicitly),
interaction craftsmanship, accessibility, subtle failure modes with
targeted regressions, security review for public deployment, evaluator
experience, engineering quality, deployment-readiness analysis of the
polling-worker vs QStash-triggered models, full validation, and
documentation of genuine AI mistakes for assessment evidence.

**Prompt 018 (AI-initiated, reliability audit).** Reviewed the listed
failure modes against code and tests; three were unverified or wrong
and became regressions: (1) pause silently dropped fan-out — events
accepted during a pause never reached the destination (D24); (2)
concurrent replay idempotence was assumed, now proven single-cycle by
the status-fence with a racing-calls test (D25); (3) ingest atomicity
under mid-transaction failure was asserted-by-design, now proven with a
trigger-forced rollback test (D26); redirect rejection similarly
end-to-end tested (D27). Accessibility/responsive sweep on live data:
overflow clean at 320/390/768/1440/1920 × 5 pages, WCAG AA contrast
clean, no unnamed icon controls, keyboard focus renders the 2px ember
outline, reduced-motion rule verified present in the served styles.
Deployment readiness written (`docs/DEPLOYMENT.md`, D28) with the
honest residual risk named: scheduling-provider unavailability pauses
delivery, never acceptance.

## 2026-12-23 — Milestone 2 final refinement and validation

**Prompt 011 (human, final review brief).** Master prompt remains
authoritative; this is a final refinement pass before the milestone gate.
Investigate desktop right-edge clipping (defect vs capture artifact);
validate desktop 1024–1920 and mobile 320–430; fix bottom-nav label
collisions, truncated filter labels, unreadable attempt outcome columns,
inconsistent incident metric alignment; audit fixture semantics
(alert-relay's event filter vs its deliveries; retry chronology;
delivery accounting); loading/error screenshots reportedly showing
active data; WCAG AA + keyboard validation; no scope expansion, no
backend wiring; validate and report with PASS/FAIL per criterion, then
STOP.

**Prompt 012 (AI-initiated, root-cause execution and validation).**
Findings and fixes, each verified in the live app:
(1) Desktop "clipping" was a capture artifact — pixel analysis of the
supplied PNGs (dependency-free PNG unfilter script) found ~7,900
content pixels touching the right edge while the DOM audit showed no
overflow; the harness scaled 1440px content for an assumed 800px window
against a ~719px capture viewport. Harness now auto-fits the real
window; new captures: 0 edge-content pixels.
(2) Loading/error previews really did render active data — the fixture
store discarded the requested scenario label when building the active
dataset for those states. Fixed; all five states verified distinct in
the DOM.
(3) alert-relay's event filter was violated by seven fixture events
(customer.created, invoice.paid, order.updated, two checkout events,
product.updated, order.created) — removed those delivery rows; filtered
destinations now produce no delivery at all, surfaced in the event
detail as an explicit "filtered out for this event type" line.
(4) `attemptTimes()` walked backwards — every schedule-generated
attempt history ran reverse-chronologically; fixed to T+0,+2,+6,+14,+30,+62
and re-timed two "awaiting retry" events (4s and 8s old) so their next
attempts are genuinely in the future.
(5) A delivered fixture delivery had no success attempt — replaced with
a five-attempt 4-fail-then-200 history.
(6) Added `vitest` fixture-regression tests (9 tests: filter respect,
chronology, before-receipt, success/fail status integrity, totals
reconciliation, episode accounting, healthy-view consistency,
events-vs-deliveries) — they caught defects (4) and (5) before
validation.
(7) Mobile: attempt rows stack identity/outcome instead of squeezing;
incident stats use fixed grids (2-col/4-col); bottom-nav labels fit at
320px (measured); failure lines wrap on mobile with title reveals;
retry countdowns render as a fixed-location chip; destinations
distinguish "previous failure — recovered" from current failures;
destination menu items show visible reasons, not hover-only tooltips.
Validation: 45 page/viewport overflow combinations clean; AA contrast
clean on 6 combos; keyboard focus renders the 2px ember outline;
26 final screenshots in `docs/screenshots/m2-final/`.
