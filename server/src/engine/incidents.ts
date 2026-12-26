import type postgres from "postgres";
import { uuidv7 } from "../db/ids.js";
type Tx = postgres.TransactionSql<Record<string, unknown>>;

// Only an observed failure joins a delivery to the current episode.
// Its membership survives successful retries and manual replay.
export async function noteFailure(
  tx: Tx,
  destinationId: string,
  deliveryId: string,
  error: string,
  opts: { terminal: boolean; quietMs: number },
) {
  const [episode] = await tx`
    INSERT INTO incidents (id,destination_id,status,quiet_until,last_failure_at,last_error)
    VALUES (${uuidv7()},${destinationId},
      ${opts.terminal ? "needs_intervention" : "recovering"}::incident_status,
      now() + (${opts.quietMs}::bigint * interval '1 millisecond'),now(),${error})
    ON CONFLICT (destination_id) WHERE status <> 'resolved' DO UPDATE SET
      quiet_until=EXCLUDED.quiet_until, last_failure_at=now(), last_error=EXCLUDED.last_error,
      status=CASE WHEN ${opts.terminal} THEN 'needs_intervention'::incident_status
                  ELSE incidents.status END, updated_at=now()
    RETURNING id`;
  await tx`UPDATE deliveries SET incident_id=${episode.id} WHERE id=${deliveryId}`;
}

export async function noteSuccess(tx: Tx, deliveryId: string, quietMs: number) {
  await tx`UPDATE incidents SET quiet_until=now()+(${quietMs}::bigint * interval '1 millisecond'),
      last_success_at=now(), updated_at=now()
    WHERE id=(SELECT incident_id FROM deliveries WHERE id=${deliveryId}) AND status <> 'resolved'`;
}

export async function resolveQuietIncidents(
  db: postgres.Sql<Record<string, unknown>>,
) {
  const rows =
    await db`UPDATE incidents SET status='resolved',closed_at=now(),updated_at=now()
    WHERE status <> 'resolved' AND quiet_until <= now()
      AND NOT EXISTS (SELECT 1 FROM deliveries d
        WHERE d.incident_id=incidents.id AND d.status <> 'delivered')
    RETURNING id`;
  return rows.length;
}
