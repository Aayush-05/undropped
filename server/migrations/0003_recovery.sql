ALTER TABLE events ADD COLUMN batch_id uuid;
CREATE INDEX events_batch ON events(batch_id) WHERE batch_id IS NOT NULL;
ALTER TABLE deliveries ADD COLUMN incident_id uuid REFERENCES incidents(id);
CREATE INDEX deliveries_incident ON deliveries(incident_id) WHERE incident_id IS NOT NULL;

-- Reconstruct membership for older episodes from failed outcomes only.
UPDATE deliveries d SET incident_id = i.id
FROM incidents i
WHERE d.destination_id=i.destination_id AND EXISTS (
  SELECT 1 FROM attempts a WHERE a.delivery_id=d.id
  AND a.outcome NOT IN ('success','in_progress')
  AND a.finished_at >= i.opened_at AND (i.closed_at IS NULL OR a.finished_at <= i.closed_at)
);
CREATE INDEX events_page ON events(received_at DESC,id DESC);
