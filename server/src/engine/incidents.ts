import type postgres from "postgres";
import { uuidv7 } from "../db/ids.js";

/**
 * Incident episode bookkeeping — executed INSIDE the same transaction
 * as the delivery outcome it reflects, so an incident can never
 * disagree with the delivery state it summarizes.
 *
 * Semantics (approved product decisions):
 * - One open episode per destination; opened by the first retryable
 *   failure while none is open.
 * - `recovering` while automatic retries are in flight.
 * - `needs_intervention` once any delivery exhausts its attempts.
 * - Resolved after `incidentQuietMs` with nothing unfinished AND
 *   nothing in terminal failure — failed deliveries awaiting replay
 *   keep the episode open, because that is precisely the intervention
 *   the workspace exists to surface. A later failure opens a NEW
 *   episode; episodes are never merged.
 * - Counts are never stored here; the API derives them from deliveries
 *   and attempts so they cannot drift.
 */

type Tx = postgres.TransactionSql<Record<string, unknown>>;

/** Retryable failure or terminal exhaustion for this destination. */
export async function noteFailure(
  tx: Tx,
  destinationId: string,
  error: string,
  opts: { terminal: boolean; quietMs: number },
): Promise<void> {
  await tx`
    INSERT INTO incidents
      (id, destination_id, status, quiet_until, last_failure_at, last_error)
    VALUES (${uuidv7()}, ${destinationId},
            ${opts.terminal ? "needs_intervention" : "recovering"}::incident_status,
            now() + (${opts.quietMs}::bigint * interval '1 millisecond'),
            now(), ${error})
    ON CONFLICT (destination_id) WHERE status <> 'resolved' DO UPDATE SET
      quiet_until = now() + (${opts.quietMs}::bigint * interval '1 millisecond'),
      last_failure_at = now(),
      last_error = ${error},
      status = CASE WHEN ${opts.terminal} THEN 'needs_intervention'::incident_status
                    ELSE incidents.status END,
      updated_at = now()`;
}

/** A successful delivery for this destination. */
export async function noteSuccess(
  tx: Tx,
  destinationId: string,
  quietMs: number,
): Promise<void> {
  await tx`
    UPDATE incidents SET
      quiet_until = now() + (${quietMs}::bigint * interval '1 millisecond'),
      last_success_at = now(),
      updated_at = now()
    WHERE destination_id = ${destinationId} AND status <> 'resolved'`;
}

/**
 * Resolve quiet episodes. Runs inside the sweep, after reclaim. An
 * episode closes only when NOTHING for that destination is unfinished
 * AND nothing sits in terminal failure — failed deliveries awaiting
 * replay keep the episode in needs_intervention, because that is
 * precisely the intervention the workspace exists to surface.
 */
export async function resolveQuietIncidents(
  db: postgres.Sql<Record<string, unknown>>,
): Promise<number> {
  const rows = await db`
    UPDATE incidents SET status = 'resolved'::incident_status,
        closed_at = now(), updated_at = now()
    WHERE status <> 'resolved' AND quiet_until < now()
      AND NOT EXISTS (
        SELECT 1 FROM deliveries d
        WHERE d.destination_id = incidents.destination_id
          AND d.status IN ('pending'::delivery_status, 'awaiting_retry'::delivery_status,
                           'in_flight'::delivery_status, 'failed'::delivery_status)
      )
    RETURNING id`;
  return rows.length;
}
