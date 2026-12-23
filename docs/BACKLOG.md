# Backlog

Minor refinements approved for later work — none block a milestone.

- **[ui] Destinations navigation label truncates visibly at 320px.** The
  bottom-nav label fits its cell but reads as cramped; consider a shorter
  label or icon-only treatment under 360px. (from M2 review)
- **[ui] Reassess max content width on ultra-wide displays.** `max-w-6xl`
  centers content on ≥1920px with wide margins; decide whether the events
  master-detail should grow proportionally or stay fixed for readability.
- **[copy] Retry exhaustion is per delivery, not per destination.** Incident
  copy like "failed six times in a row" should make explicit that
  exhaustion applies to an individual delivery; a destination keeps
  receiving new events while older deliveries sit failed.
- **[copy] Error-state messaging must not overstate durability.** The
  error panel says accepted events "remain stored" — accurate for the
  accepted-durability guarantee, but keep every future error state
  scoped to what is actually verified.
