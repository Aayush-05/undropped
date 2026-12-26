> **Early design notes, 23 December 2026.** This is a record of the build process. For the shipped behavior see [the README](../README.md), [architecture](../ARCHITECTURE.md) and [live checks](VERIFICATION.md).

# Research

Reviewed 2026-12-23. Sources are public documentation pages fetched directly;
nothing below is invented, and product dashboards that require an account
were reviewed via their public docs, not by clicking through the product.
Findings are marked **[V]** (verified against the cited source) or **[H]**
(hypothesis — not yet validated with users or experiments).

## 1. How senders handle failure (provider conventions)

| Provider | Automatic retries | Success means | Timeout | On exhaustion |
|---|---|---|---|---|
| Stripe (live mode) | Up to 3 days, exponential backoff | 2xx | not published | Event marked failed; endpoint disabled after 3 days of continuous failure |
| Shopify | 8 retries over **4 hours** (since Sept 2024; previously 19 over 48h) | 200-series only; 3xx is a failure | 1s connect / 5s total | After repeated failures, Admin API subscriptions can be removed. Shopify emails warnings. |
| GitHub | **None** | 2xx | 10s | Manual redeliver only, and only for 3 days |
| Svix (sender infra) | 8 attempts over ~27h (immediate, 5s, 5m, 30m, 2h, 5h, 10h, 10h) | 2xx | 30s | `message.attempt.exhausted` operational webhook; endpoint disabled after 5 days of failures |

Sources:
- Stripe — Webhooks & event destinations: https://docs.stripe.com/webhooks ,
  https://docs.stripe.com/events/manage-webhook-endpoints ,
  https://docs.stripe.com/workbench/event-destinations
- Shopify — Verify deliveries / Troubleshoot webhooks:
  https://shopify.dev/docs/apps/build/webhooks/verify-deliveries ,
  https://shopify.dev/docs/apps/build/webhooks/troubleshoot
- GitHub — Handling failed webhook deliveries / Redelivering webhooks:
  https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries ,
  https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks
- Svix — Retry schedule: https://docs.svix.com/retries

**[V] The receiver's margin is shrinking.** Shopify cut its window from 48h to
4h in 2024. Repeated failures can remove subscriptions created through the Admin API.
GitHub performs zero automatic retries. Stripe gives 3 days but a manual
resend does not cancel its automatic schedule, so recovery tooling on the
receiver side must be idempotent and aware of concurrent automatic retries.

**[V] Recovery burden is entirely on the receiver, and the receiver's own
downtime is the risk.** Each provider documents the same DIY pattern:
- GitHub: write a scheduled script, paginate deliveries, deduplicate by
  delivery GUID, redeliver via REST API.
- Stripe: paginate the Events API with `delivery_success=false`, write
  idempotent processing code, respond 200 to stop automatic retries.
- Shopify: re-subscribe and import the missed data yourself.

## 2. Receiver-side infrastructure (direct competitors)

### Hookdeck
- **[V]** At-least-once delivery guarantee; retries automatic (linear or
  exponential, configurable per connection, up to 50 attempts / 1 week) and
  manual, individually or in bulk. https://hookdeck.com/docs/retries
- **[V]** Retry vs replay are distinct operations: a retry adds an attempt to
  the same event/destination; a replay re-ingests the original request as new
  entities. https://hookdeck.com/docs/events
- **[V]** `x-hookdeck-will-retry-after` header tells the destination when the
  next attempt will come; `Retry-After` from the destination is honored
  (max 7 days; `-1` cancels). Default delivery timeout 60s, max 15 minutes.
- **[V]** "Issues & Notifications" can alert on the *first* failed attempt or
  the *last* failed retry, explicitly to distinguish "temporary hiccups from
  systemic problems". Issues are alert records — not a recovery workspace with
  progress counts.

### Convoy
- **[V]** Retry strategies: linear or exponential (`interval * 2^n` with
  jitter, capped by `max_retry_seconds`, default cap 2h). Their published
  reasoning framework: first 5 retries within 30 minutes, total span under 24
  hours. https://www.getconvoy.io/docs/webhook-guides/webhook-retries
- **[V]** Dead endpoints: an endpoint that exhausts retries becomes
  `Inactive`; **new events are set to `Discarded` while inactive**.
  Reactivation is manual: retry one failed delivery, then batch-retry the
  rest. https://www.getconvoy.io/docs/product-manual/endpoints
- **[V]** `X-Convoy-Idempotency-Key` header on every delivery; at-least-once
  is the default delivery mode, at-most-once is opt-in.

### Webhook.site
- **[V]** Unique token URLs that capture and inspect any request (free URLs
  expire after 1 week / 50 requests); appending `/404` to the URL is the
  documented way to "test retry logic"; a CLI forwards captured requests to
  localhost. It captures requests; it is not a durable delivery pipeline.
  https://webhook.site , https://docs.webhook.site

## 3. Cross-cutting conventions (adopted by undropped)

**[V] Idempotency keys are standard.** Stripe event IDs, Standard Webhooks
`webhook-id`, `X-Convoy-Idempotency-Key`, GitHub's `X-GitHub-Delivery` GUID
(which is deliberately constant across redeliveries).

**[V] No serious system claims exactly-once.** Every system above is
documented at-least-once.

**[V] Backoff shape.** Exponential with jitter, capped, is the consensus;
Svix's public schedule is a fixed lookup table rather than a pure formula.

**[V] Non-2xx is failure, including 3xx.** Stripe, Svix and Shopify treat
redirects as failures rather than following them (a sender that follows
redirects makes delivery depend on a hop it cannot verify).

**[V] Retryable vs non-retryable classification.** Svix's guidance: retry
5xx/408/429 and network errors; do not retry 4xx config errors; `410` is the
clearest stop signal. Hookdeck defaults to retrying all non-2xx but
recommends configuring `>=500` only. Convoy offers an at-most-once mode where
any HTTP response is final.

**[V] Timeout norms:** Shopify 5s, GitHub 10s, Svix 30s, Hookdeck 60s
(configurable to 15 min).

## 4. Cognitive overhead in existing workflows

**[V]** Recovery UIs are per-delivery lists: Stripe's Event deliveries tab
(Delivered/Pending/Failed + next retry time), GitHub's Recent deliveries
(3-day window, manual redeliver), Shopify's Logs (7-day window, filters by
topic/status). None group failures by destination episode with recovery
progress.

**[V]** The closest existing affordances:
- Svix "Recover Failed" — bulk retry all failed messages from a given date.
- Convoy dead endpoints — a destination-level failure signal with manual
  reactivation, but events arriving while dead are discarded from delivery.
- Hookdeck Issues — first-failure / last-retry alerts.

**[V]** Nobody frames failure as an *episode with recovery progress*
(affected count → recovered count → needs-intervention count), and nobody
makes "recovery is already happening automatically" a first-class UI state.
That framing is undropped's differentiating bet.

## 5. Hypotheses (unvalidated)

- **[H1]** During an incident, a senior engineer's real questions are: did we
  receive it; was it delivered; what's affected; is recovery automatic; do I
  need to intervene. (Supported indirectly by the universal existence of
  per-delivery recovery tooling and by every provider's "recover missing
  data" guidance; not validated with real users.)
- **[H2]** The correct unit of recovery action is the destination, not the
  event: "the orders service is back — flush its backlog" is the actual
  decision engineers make. (Aligned with Convoy's dead-endpoint model and
  Shopify's "high failure rate on a single webhook" prioritization.)
- **[H3]** A five-second incident readout (destination, began at, affected
  events, recovery in progress vs needs intervention) beats a delivery list
  during incidents.
- **[H4]** A self-contained playground with simulated destinations is
  necessary for evaluation, and doubles as the product's fastest onboarding
  path. No competitor offers a no-backend evaluation path.
- **[H5]** Three destinations and one ingest endpoint suffice to demonstrate
  the value; enterprise features (teams, SSO, audit trails) would not change
  the assessment.

## 6. Deliberately not adopted

- **Convoy's discard-while-dead semantics.** Protecting a struggling
  destination is reasonable, but discarding new deliveries contradicts
  undropped's core promise ("every event accounted for"). We queue with
  backoff instead and let bounded per-destination concurrency provide the
  protection.
- **Removing routes after failure.** Routes stay in place.
- **Exactly-once claims.** Never; we document the crash window where the
  destination processed a request but the worker died before recording it.
- **Competitor layouts, branding, or visual assets.** Principles only.
