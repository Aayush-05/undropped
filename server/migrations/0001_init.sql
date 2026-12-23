-- undropped schema 0001 — events, destinations, deliveries, attempts.
--
-- Durability contract: an event is inserted in the same transaction as
-- its delivery rows, and the ingest endpoint only acknowledges (202)
-- after that transaction commits. Postgres is the only source of truth;
-- no in-memory queue holds accepted work.

CREATE TABLE ingest_endpoints (
  id UUID PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE destinations (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  -- comma-separated event-type prefixes; NULL delivers every event type
  event_filter TEXT,
  -- custom headers sent with every delivery; values are stored server-side
  -- and never echoed back in full by the API
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  timeout_ms INT NOT NULL DEFAULT 5000,
  concurrency_limit INT NOT NULL DEFAULT 5,
  paused BOOL NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE events (
  id UUID PRIMARY KEY,
  endpoint_id UUID NOT NULL REFERENCES ingest_endpoints(id),
  type TEXT NOT NULL,
  source TEXT NOT NULL,
  headers JSONB NOT NULL,
  payload JSONB NOT NULL,
  payload_bytes INT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX events_received_idx ON events (received_at DESC);

CREATE TYPE delivery_status AS ENUM
  ('pending', 'in_flight', 'awaiting_retry', 'delivered', 'failed');

CREATE TABLE deliveries (
  id UUID PRIMARY KEY,
  event_id UUID NOT NULL REFERENCES events(id),
  destination_id UUID NOT NULL REFERENCES destinations(id),
  status delivery_status NOT NULL DEFAULT 'pending',
  -- attempts started in the CURRENT replay cycle (a replay resets this)
  attempt_count INT NOT NULL DEFAULT 0,
  -- replay cycles: 1 = original, 2+ = after manual replay
  cycle INT NOT NULL DEFAULT 1,
  max_attempts INT NOT NULL DEFAULT 6,
  next_attempt_at TIMESTAMPTZ,
  last_status_code INT,
  last_error TEXT,
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, destination_id)
);
-- The worker's claim query: due work, oldest first.
CREATE INDEX deliveries_due_idx
  ON deliveries (next_attempt_at)
  WHERE status IN ('pending', 'awaiting_retry');
CREATE INDEX deliveries_dest_idx ON deliveries (destination_id, status);
-- The reclaim query.
CREATE INDEX deliveries_lease_idx
  ON deliveries (lease_expires_at)
  WHERE status = 'in_flight';

CREATE TYPE attempt_outcome AS ENUM
  ('in_progress', 'success', 'retryable', 'non_retryable', 'timeout',
   'network_error', 'interrupted');

-- One row per HTTP request actually started. Rows are written at claim
-- ('in_progress'), updated with the observed outcome, and marked
-- 'interrupted' by reclaim if the worker died mid-request. Truthful
-- history, including the unobserved case.
CREATE TABLE attempts (
  id UUID PRIMARY KEY,
  delivery_id UUID NOT NULL REFERENCES deliveries(id),
  attempt_number INT NOT NULL,
  cycle INT NOT NULL DEFAULT 1,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  status_code INT,
  latency_ms INT,
  outcome attempt_outcome NOT NULL DEFAULT 'in_progress',
  detail TEXT
);
CREATE INDEX attempts_delivery_idx ON attempts (delivery_id, attempt_number, cycle);
