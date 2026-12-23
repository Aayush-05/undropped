# PRODUCT

**undropped — every event accounted for.**

## The problem

When a SaaS provider sends a webhook and the receiver's service is down,
missed, slow or returning errors, the provider's own retry budget is all
the receiver gets. And that budget is shrinking: GitHub performs no
automatic retries at all; Shopify retries only 8 times over 4 hours and
then silently deletes the subscription; Stripe gives 3 days but its
manual resend does not even stop its automatic schedule. During an
incident, the on-call engineer faces hundreds of identical failed
delivery rows and no answer to the only questions that matter: did we
receive it, was it delivered, is recovery automatic, and do I need to
intervene?

## Target user

Riya — a senior engineer on a small team whose service consumes
third-party webhooks. She is on call when the orders service falls over
for twenty minutes. She needs certainty about what was lost and a safe
way to recover it, not another analytics dashboard.

## Primary user objective

Turn post-failure uncertainty into a five-second read:
1. Did we receive the event? (always yes — stored before the 202)
2. Was it delivered to each destination?
3. Is recovery happening automatically?
4. What needs me, and what happens if I act?

## Research findings (verified sources in docs/RESEARCH.md)

- The receiver's margin is collapsing: GitHub does not retry; Shopify
  retries 8×/4h then unsubscribes; Stripe retries 3 days.
- Every receiver's documented recovery path is a DIY script (paginate,
  dedupe, redeliver) — the recovery burden falls entirely downstream.
- Existing receiver-side tools stop short: Hookdeck's Issues are alert
  records; Convoy discards new events while a destination is dead;
  nobody frames failure as an episode with visible recovery progress.

## Product differentiation

undropped groups failures into destination-scoped **incidents** — one
problem, not a hundred rows. Each episode states what is affected, how
many deliveries recovered automatically, how many still retry, and how
many need replay; the replay action is scoped to exactly that episode's
failed deliveries and warns about duplicates truthfully. Contrasts worth
naming: undropped never discards accepted events (Convoy does), never
removes subscriptions (Shopify does), and never claims exactly-once
(nobody can).

## The additional feature: incident grouping

Chosen over alternatives for a specific reason: the unit of recovery
decision is the destination ("the orders service is back — flush its
backlog"), not the event. Attempt-diffing, alert integrations and
ordering guarantees were rejected as niche, boilerplate or dishonest.

## Deliberate exclusions

No authentication system beyond the demo access code; no subscription
engine (one ingest endpoint fans out to all matching destinations, with
per-destination event-type prefix filters); no teams, roles or billing;
no dark mode; no charts. These are scope decisions, not gaps.

## Visual design intent

A calm, precise instrument: warm off-white surfaces, near-black ink,
one ember-rust accent, semantic color reserved for system states,
Inter + JetBrains Mono, tabular numerals, dense but readable tables,
a sentence-level status headline on the Overview instead of KPI cards.

## Changes after the first design iteration

Documented in docs/DESIGN.md §"Refinement pass": status headline as the
focal point; warning color separated from brand accent; every metric
derived from one dataset (fixtures included — hardcoded totals
contradicted themselves); terminal attempts never claim another retry;
attempt history as an aligned readout; playground as a test bench;
designed loading/error states; accessibility hardening (AA contrast
failure found and fixed programmatically).

## At-least-once, stated plainly

If a destination processes a request but the worker dies before
recording the 2xx, the delivery is retried and may arrive twice. Every
request carries `undropped-delivery-id` (stable across retries and
replays of the same delivery) and `undropped-attempt-id` (unique per
attempt) so consumers deduplicate. Durable **acceptance** (the 202
follows the transaction) is a different guarantee from successful
**delivery**, and undropped claims only what it can prove.

## Known limitations

Per-process rate/concurrency caps; the deployed demo's QStash janitor
cannot bound recovery during a scheduling-provider outage (disclosed in
docs/DEPLOYMENT.md, never claimed otherwise); retry countdowns tick at
the 3s polling granularity.

## Next steps and success metrics

Success = time-to-certainty during an incident. Next: message-signature
verification on ingest (Standard Webhooks), notification routing,
retention controls, and an ingest-side idempotency-key option. None are
required to demonstrate the core value: recovery as one decision.
