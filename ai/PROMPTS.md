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
