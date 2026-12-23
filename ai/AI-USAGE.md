# AI usage (assignment evidence)

All AI work was performed with GLM (OpenCode harness) under the human
direction recorded below. Raw session files are preserved by the
harness per session; this record indexes them against the work.

## Genuine examples — as they actually happened

**Bugs discovered through human review / direction (not invented):**
- The fixture dataset violated alert-relay's own event filter — seven
  events had deliveries to a destination whose filter excludes them.
  Found during the human-requested Milestone-2 consistency audit;
  corrected, and pinned by regression tests so fixtures can never drift
  again.
- The supplied desktop screenshots appeared clipped on the right. The
  human asked for investigation before layout changes: pixel-level PNG
  analysis proved it was a capture-harness artifact (the harness scaled
  1440px content for an assumed 800px window against a ~719px capture
  viewport), not an app defect — 0 content pixels touched the edge
  after the harness auto-fit fix.
- Milestone-4 live review direction ("audit for subtle failure modes")
  surfaced that episodes auto-resolved while failed deliveries awaited
  replay — resolution now requires no terminal failures.
- The Milestone-5 reliability audit direction found that pausing a
  destination silently dropped fan-out for events accepted during the
  pause — fixed to hold deliveries as visible pending rows.

**AI mistakes, recorded as they happened (each with its fix):**
- `attemptTimes()` walked backwards in time: every schedule-generated
  attempt history ran reverse-chronologically — caught by the new
  regression suite, not by luck.
- A "delivered" fixture had no success attempt — self-contradictory
  state, caught by the same suite.
- Lease-fence precision loss: a Postgres-computed `now()+interval` lease
  carries microseconds a JS `Date` round-trips to milliseconds, so
  every completion silently "lost the race". Leases are now generated in
  application code and stored exactly.
- postgres.js returns JSONB as strings — the engine was double-encoding
  payloads (caught by asserting the destination's received body).
- The SSRF lookup callback handled only node's single-address form; the
  `all:true` form (autoSelectFamily path) failed when `localhost`
  resolved via IPv6 first — found live against the running stack.
- An invalid `IN (array)` in bulk replay; ESLint caught a real
  rules-of-hooks violation in the mobile nav.

**Prompts that changed implementation direction:**
- The Milestone-1 hosting prompt rejected paid-by-default deployment
  and required evaluating the Vercel + Supabase + QStash free-tier
  model before committing — the transport-agnostic `runSweep()` design
  came from that constraint.
- The Milestone-2 review approved direction but rejected visual
  execution ("a generic internal admin tool") — the status-headline
  hierarchy, one-dataset metric derivation and accessibility hardening
  all followed from that verdict.
- The Milestone-4 approval conditioned progression on completing
  reliability regressions for unverified modes — concurrent replay,
  ingest atomicity, redirect rejection and pause semantics came from
  it.
- The Milestone-6 database decision: the human directed evaluation of
  Neon as the production database after Supabase's free-project limit
  blocked project creation, preserving all existing projects.

**Human decisions preserved verbatim (from the session record):**
- "Prefer free hosting if it satisfies all acceptance criteria without
  compromising reliability. Otherwise, Railway Hobby is acceptable."
- "Do not pause, delete, modify or repurpose any existing Supabase
  projects."
- "Ember rust" (the accent), "Incident grouping confirmed as the
  differentiating feature," "Ensure the demo access code is validated
  server-side… Keep webhook ingestion authentication separate from
  dashboard access."

Raw prompt history with dates: `ai/PROMPTS.md`. Session transcripts
are preserved by the harness for each milestone and exported to
`ai/sessions/` before submission.
