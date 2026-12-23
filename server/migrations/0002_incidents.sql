-- undropped schema 0002 — incident episodes and playground simulators.

CREATE TYPE incident_status AS ENUM ('recovering', 'needs_intervention', 'resolved');

-- One OPEN incident per destination (partial unique index); resolved
-- episodes are history. The engine opens an episode on the first
-- retryable failure, escalates to needs_intervention on the first
-- exhausted delivery, and resolves after a quiet period with no
-- unfinished deliveries. Counts are DERIVED from deliveries on read —
-- this table is the episode boundary, never a cache of numbers.
CREATE TABLE incidents (
  id UUID PRIMARY KEY,
  destination_id UUID NOT NULL REFERENCES destinations(id),
  status incident_status NOT NULL DEFAULT 'recovering',
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  -- extended on every failure/success; resolution requires quiet_until < now()
  quiet_until TIMESTAMPTZ NOT NULL,
  last_failure_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX incidents_open_per_destination
  ON incidents (destination_id)
  WHERE status <> 'resolved';
CREATE INDEX incidents_resolved_idx
  ON incidents (closed_at DESC)
  WHERE status = 'resolved';

-- Playground simulator state. The delivery engine POSTs to
-- /simulators/:name, which reads THIS table — failures, delays and
-- recovery are real backend state, never frontend timers.
CREATE TABLE simulators (
  name TEXT PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'ok',       -- ok | failing | slow
  recovered BOOL NOT NULL DEFAULT TRUE,   -- sim-fail: false while failing
  delay_ms INT NOT NULL DEFAULT 8000     -- sim-slow response delay
);

INSERT INTO simulators (name, mode, recovered, delay_ms) VALUES
  ('sim-ok', 'ok', TRUE, 0),
  ('sim-fail', 'failing', FALSE, 0),
  ('sim-slow', 'slow', TRUE, 8000);
