# undropped

**Every event accounted for.**

Webhook reliability and recovery infrastructure for engineering teams. External
providers (Stripe, Shopify, GitHub, anything) POST events to unique ingestion
endpoints. undropped persists every accepted event before acknowledging it,
fans each event out to independent delivery jobs — one per destination — and
retries failures with bounded exponential backoff until they are delivered or
exhausted. Every attempt is recorded. Failures are grouped into
destination-scoped incidents so recovery is a decision, not an investigation.

> At-least-once delivery. Never exactly-once. Consumers should deduplicate on
> the stable delivery and event identifiers included with every request.

## Status

Milestone 1 (Discovery) complete. The application is specified and designed,
not yet implemented. See:

- [`docs/RESEARCH.md`](docs/RESEARCH.md) — competitive research, verified
  findings with sources, and open hypotheses.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — lightweight decision log.
- [`docs/PLAN.md`](docs/PLAN.md) — execution milestones and effort budget.

## License

All rights reserved (private repository).
