import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";
import { deliver } from "./deliver.js";
import { backoffDelayMs, parseRetryAfter } from "./retry.js";
import {
  noteFailure,
  noteSuccess,
  resolveQuietIncidents,
} from "./incidents.js";

/**
 * The delivery engine — one transport-agnostic core with two drivers:
 * the standalone worker loop (dev, tests, self-hosting, Railway fallback)
 * and, in the deployed demo, the QStash-callback function calling the
 * same sweep (M6). Postgres is the only source of truth in both.
 *
 * Concurrency and race safety:
 * - Claiming uses SELECT … FOR UPDATE SKIP LOCKED, so parallel workers
 *   (or overlapping sweeps) never claim the same delivery.
 * - A claim holds a lease (lease_expires_at). Completions are fenced by
 *   that lease value: if a reclaim stole the delivery, a late response
 *   updates its own attempt row (the request really happened) but cannot
 *   overwrite the newer delivery state.
 * - Expired leases are reclaimed: back to awaiting_retry (or terminal
 *   failed if the final attempt was in flight), with their stale
 *   in_progress attempt marked 'interrupted'.
 * - Rank before limiting. A short transaction lock makes the capacity
 *   check consistent across simultaneous serverless invocations.
 */

export interface SweepStats {
  reclaimed: number;
  claimed: number;
  deferred: number;
  delivered: number;
  retryScheduled: number;
  failed: number;
  raced: number;
  blocked: number;
}

interface ClaimedRow {
  id: string;
  event_id: string;
  destination_id: string;
  attempt_count: number;
  cycle: number;
  max_attempts: number;
  lease_expires_at: Date;
  dest_url: string;
  dest_headers: Record<string, string> | null;
  dest_timeout_ms: number;
  incident_id: string | null;
  payload: unknown;
}

export class DeliveryEngine {
  private executions = new Set<Promise<void>>();

  constructor(
    private db: Db,
    private cfg: Config,
  ) {}

  get inFlight(): number {
    return this.executions.size;
  }

  hasCapacity(): boolean {
    return this.inFlight < this.cfg.globalConcurrency;
  }

  async waitForSlot() {
    if (this.inFlight) await Promise.race(this.executions);
  }

  /** Await every execution started by this engine instance. */
  async drain(): Promise<void> {
    while (this.executions.size > 0) {
      await Promise.allSettled([...this.executions]);
    }
  }

  /**
   * One sweep: reclaim expired claims, claim due deliveries, execute
   * what capacity allows, release the rest. Returns as soon as executions
   * have STARTED — callers poll again without waiting on slow deliveries.
   */
  sweepOnce(): Promise<SweepStats> {
    return this.runSweep();
  }

  private async runSweep(): Promise<SweepStats> {
    const stats: SweepStats = {
      reclaimed: 0,
      claimed: 0,
      deferred: 0,
      delivered: 0,
      retryScheduled: 0,
      failed: 0,
      raced: 0,
      blocked: 0,
    };

    stats.reclaimed = await this.reclaimExpired();
    await resolveQuietIncidents(this.db);
    if (!this.hasCapacity()) return stats;

    const capacity = this.cfg.globalConcurrency - this.inFlight;
    const claimed = await this.claimBatch(
      Math.min(this.cfg.sweepBatchSize, capacity),
    );
    stats.claimed = claimed.length;

    for (const row of claimed) this.startExecution(row, stats);
    return stats;
  }

  async reclaimExpired(): Promise<number> {
    return this.db.begin(async (tx) => {
      const expired = await tx`
        UPDATE deliveries SET status=CASE WHEN attempt_count >= max_attempts
            THEN 'failed'::delivery_status ELSE 'awaiting_retry'::delivery_status END,
          last_error='Worker stopped before recording the response.',
          next_attempt_at=CASE WHEN attempt_count >= max_attempts THEN NULL ELSE now() END,
          claimed_at=NULL, lease_expires_at=NULL, updated_at=now()
        WHERE id IN (SELECT id FROM deliveries WHERE status='in_flight'
          AND lease_expires_at < now() ORDER BY id FOR UPDATE SKIP LOCKED)
        RETURNING id,destination_id,status,last_error`;
      if (!expired.length) return 0;
      await tx`UPDATE attempts SET outcome='interrupted',finished_at=now(),
        detail='Worker did not record an outcome before the lease expired.'
        WHERE outcome='in_progress' AND delivery_id=ANY(${expired.map((d) => d.id)}::uuid[])`;
      for (const row of expired.sort((a, b) =>
        a.destination_id.localeCompare(b.destination_id),
      )) {
        await noteFailure(tx, row.destination_id, row.id, row.last_error, {
          terminal: row.status === "failed",
          quietMs: this.cfg.incidentQuietMs,
        });
      }
      return expired.length;
    });
  }

  private async claimBatch(limit: number): Promise<ClaimedRow[]> {
    const rows = await this.db.begin(async (tx) => {
      // Serialize slot assignment only. HTTP calls happen after COMMIT.
      await tx`SELECT pg_advisory_xact_lock(7612025)`;
      const lease = new Date(Date.now() + this.cfg.leaseMs);
      return tx<ClaimedRow[]>`
        WITH running AS (
          SELECT destination_id,count(*) AS used FROM deliveries
          WHERE status='in_flight' GROUP BY destination_id
        ), ranked AS (
          SELECT d.id, d.next_attempt_at,
            row_number() OVER(PARTITION BY d.destination_id ORDER BY d.next_attempt_at,d.id) AS slot,
            least(dest.concurrency_limit,${this.cfg.destinationConcurrency}) - coalesce(r.used,0) AS available
          FROM deliveries d JOIN destinations dest ON dest.id=d.destination_id
          LEFT JOIN running r ON r.destination_id=d.destination_id
          WHERE d.status IN ('pending','awaiting_retry') AND NOT dest.paused
            AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= now())
        ), due AS (
          SELECT d.id FROM deliveries d JOIN ranked r ON d.id=r.id
          WHERE r.slot <= r.available AND d.status IN ('pending','awaiting_retry')
          ORDER BY r.slot,r.next_attempt_at,d.id
          LIMIT greatest(0,least(${limit}::int,${this.cfg.globalConcurrency}::int -
            (SELECT count(*) FROM deliveries WHERE status='in_flight')))
          FOR UPDATE OF d SKIP LOCKED
        )
        UPDATE deliveries d SET status='in_flight',claimed_at=now(),
          lease_expires_at=${lease},updated_at=now()
        FROM due,destinations dest,events e
        WHERE d.id=due.id AND dest.id=d.destination_id AND e.id=d.event_id
        RETURNING d.id,d.event_id,d.destination_id,d.attempt_count,d.cycle,
          d.max_attempts,d.lease_expires_at,d.incident_id,
          dest.url AS dest_url,dest.headers AS dest_headers,
          dest.timeout_ms AS dest_timeout_ms,e.payload AS payload`;
    });
    // postgres.js returns JSONB as strings — parse before use so the
    // payload is delivered verbatim (not double-encoded) and destination
    // headers apply as real headers.
    for (const row of rows) {
      if (typeof row.payload === "string")
        row.payload = JSON.parse(row.payload);
      if (typeof row.dest_headers === "string") {
        row.dest_headers = JSON.parse(row.dest_headers) as Record<
          string,
          string
        >;
      }
    }
    return rows;
  }

  private startExecution(row: ClaimedRow, stats: SweepStats): void {
    const p = (async () => {
      try {
        await this.executeClaimedDelivery(row, stats);
      } catch (err) {
        // A database or unexpected error mid-execution: the lease will
        // expire and reclaim handles it. Never crash the worker.
        console.error(
          `[engine] unexpected error for delivery ${row.id}:`,
          err instanceof Error ? err.message : err,
        );
      }
    })();

    this.executions.add(p);
    const done = () => this.executions.delete(p);
    p.then(done, done);
  }

  private async executeClaimedDelivery(
    row: ClaimedRow,
    stats: SweepStats,
  ): Promise<void> {
    // 1. Reserve the attempt number under the lease fence and open its
    //    attempt row (in_progress). One transaction, one increment.
    const attempt = await this.db.begin(async (tx) => {
      const updated = await tx`
        UPDATE deliveries
        SET attempt_count = attempt_count + 1, updated_at = now()
        WHERE id = ${row.id} AND status = 'in_flight'
          AND lease_expires_at = ${row.lease_expires_at}
        RETURNING attempt_count`;
      if (updated.length === 0) return null;
      const attemptId = uuidv7();
      await tx`
        INSERT INTO attempts (id, delivery_id, attempt_number, cycle, started_at)
        VALUES (${attemptId}, ${row.id}, ${updated[0].attempt_count}, ${row.cycle}, now())`;
      return {
        attemptId: attemptId as string,
        attemptNumber: updated[0].attempt_count as number,
      };
    });
    if (attempt === null) {
      // A reclaim stole the delivery between claim and execution.
      stats.raced++;
      return;
    }

    // 2. The real HTTP request.
    const result = await deliver({
      url: row.dest_url,
      timeoutMs: row.dest_timeout_ms,
      customHeaders: row.dest_headers ?? {},
      payload: row.payload,
      eventId: row.event_id,
      deliveryId: row.id,
      attemptId: attempt.attemptId,
      attemptNumber: attempt.attemptNumber,
      responseCapBytes: this.cfg.responseCapBytes,
      allowPrivate: this.cfg.allowPrivateDestinationHosts,
    });

    // 3. Record outcome (attempt row always — it happened) and the next
    //    delivery state (fenced by our lease).
    const outcome = result.outcome;
    const exhausted = attempt.attemptNumber >= row.max_attempts;
    const terminal =
      outcome === "success" || outcome === "non_retryable" || exhausted;

    let nextDelayMs = 0;
    if (!terminal) {
      nextDelayMs = backoffDelayMs(this.cfg, attempt.attemptNumber);
      const retryAfter = parseRetryAfter(
        result.retryAfterMs,
        this.cfg.retryAfterCapMs,
      );
      if (retryAfter !== null) nextDelayMs = retryAfter;
    }

    const lease = row.lease_expires_at;
    const updatedRows = await this.db.begin(async (tx) => {
      await tx`
        UPDATE attempts
        SET outcome = ${outcome}::attempt_outcome,
            status_code = ${result.statusCode},
            latency_ms = ${result.latencyMs},
            finished_at = now(),
            detail = ${result.detail}
        WHERE id = ${attempt.attemptId}`;

      let updated;
      if (outcome === "success") {
        updated = await tx`
          UPDATE deliveries
          SET status = 'delivered'::delivery_status,
              delivered_at = now(),
              last_status_code = ${result.statusCode},
              last_error = NULL,
              next_attempt_at = NULL,
              claimed_at = NULL,
              lease_expires_at = NULL,
              updated_at = now()
          WHERE id = ${row.id} AND lease_expires_at = ${lease}
          RETURNING id`;
        // Same transaction: an incident can never disagree with delivery state.
        if (updated.length && row.incident_id)
          await noteSuccess(tx, row.id, this.cfg.incidentQuietMs);
      } else if (terminal) {
        updated = await tx`
          UPDATE deliveries
          SET status = 'failed'::delivery_status,
              last_status_code = ${result.statusCode},
              last_error = ${
                exhausted
                  ? `Retries exhausted — ${result.detail ?? "no response recorded"}`
                  : result.detail
              },
              next_attempt_at = NULL,
              claimed_at = NULL,
              lease_expires_at = NULL,
              updated_at = now()
          WHERE id = ${row.id} AND lease_expires_at = ${lease}
          RETURNING id`;
        if (updated.length)
          await noteFailure(
            tx,
            row.destination_id,
            row.id,
            updated[0]?.last_error ?? result.detail ?? "Delivery failed",
            {
              terminal: true,
              quietMs: this.cfg.incidentQuietMs,
            },
          );
      } else {
        updated = await tx`
          UPDATE deliveries
          SET status = 'awaiting_retry'::delivery_status,
              last_status_code = ${result.statusCode},
              last_error = ${result.detail},
              next_attempt_at = now() + (${nextDelayMs}::bigint * interval '1 millisecond'),
              claimed_at = NULL,
              lease_expires_at = NULL,
              updated_at = now()
          WHERE id = ${row.id} AND lease_expires_at = ${lease}
          RETURNING id`;
        if (updated.length)
          await noteFailure(
            tx,
            row.destination_id,
            row.id,
            result.detail ?? "Delivery failed",
            {
              terminal: false,
              quietMs: this.cfg.incidentQuietMs,
            },
          );
      }
      return updated.length;
    });

    if (updatedRows === 0) {
      // The delivery state was already moved on (reclaim) — our outcome is
      // recorded in the attempt history, which is what happened.
      stats.raced++;
      return;
    }
    if (outcome === "success") stats.delivered++;
    else if (terminal) stats.failed++;
    else stats.retryScheduled++;
  }
}
