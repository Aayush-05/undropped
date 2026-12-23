import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";
import { deliver } from "./deliver.js";
import { backoffDelayMs, parseRetryAfter } from "./retry.js";
import { noteFailure, noteSuccess, resolveQuietIncidents } from "./incidents.js";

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
 * - Per-destination concurrency is enforced in-process; a saturated
 *   destination's claimed rows are released immediately so healthy
 *   destinations are never starved. Slow destinations cannot consume
 *   global capacity beyond their per-destination share.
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
  dest_concurrency: number;
  payload: unknown;
}

export class DeliveryEngine {
  private destInFlight = new Map<string, number>();
  private globalInFlight = 0;
  private executions = new Set<Promise<void>>();

  constructor(
    private db: Db,
    private cfg: Config,
  ) {}

  get inFlight(): number {
    return this.globalInFlight;
  }

  hasCapacity(): boolean {
    return this.globalInFlight < this.cfg.globalConcurrency;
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

    const capacity = this.cfg.globalConcurrency - this.globalInFlight;
    const claimed = await this.claimBatch(Math.min(this.cfg.sweepBatchSize, capacity));
    stats.claimed = claimed.length;

    const deferred: Array<{ row: ClaimedRow }> = [];
    for (const row of claimed) {
      const destCap = Math.min(row.dest_concurrency, this.cfg.destinationConcurrency);
      const destRunning = this.destInFlight.get(row.destination_id) ?? 0;
      if (destRunning >= destCap || !this.hasCapacity()) {
        deferred.push({ row });
        continue;
      }
      this.startExecution(row, stats);
    }

    if (deferred.length > 0) {
      // Released with next_attempt_at untouched: still due, picked up by
      // the next sweep that has destination capacity.
      await this.releaseRows(deferred.map((d) => d.row.id));
      stats.deferred = deferred.length;
    }
    return stats;
  }

  /** Return in-flight deliveries whose lease expired to the retry pool. */
  async reclaimExpired(): Promise<number> {
    const reclaimedIds = await this.db`
      WITH expired AS (
        SELECT id, attempt_count, max_attempts
        FROM deliveries
        WHERE status = 'in_flight' AND lease_expires_at < now()
        FOR UPDATE SKIP LOCKED
      )
      UPDATE deliveries d
      SET status = CASE WHEN d.attempt_count >= d.max_attempts
              THEN 'failed'::delivery_status
              ELSE 'awaiting_retry'::delivery_status END,
          next_attempt_at = now(),
          last_error = CASE
            WHEN d.attempt_count >= d.max_attempts
              THEN 'Worker lost the claim during the final attempt — delivery marked failed.'
              ELSE COALESCE(d.last_error, 'Claim expired before an outcome was recorded.') END,
          claimed_at = NULL,
          lease_expires_at = NULL,
          updated_at = now()
      FROM expired
      WHERE d.id = expired.id
      RETURNING d.id`;

    if (reclaimedIds.length > 0) {
      await this.db`
        UPDATE attempts a
        SET outcome = 'interrupted'::attempt_outcome,
            finished_at = now(),
            detail = COALESCE(a.detail, 'Worker did not record an outcome before the claim expired.')
        WHERE a.outcome = 'in_progress'
          AND a.delivery_id IN (SELECT id FROM deliveries WHERE status <> 'in_flight')`;

      // A final attempt lost to a crash is a terminal failure — the
      // destination's episode escalates to needing intervention.
      const reclaimedIdList = reclaimedIds.map((r) => r.id);
      await this.db`
        UPDATE incidents i SET
          status = 'needs_intervention'::incident_status,
          quiet_until = now() + (${this.cfg.incidentQuietMs}::bigint * interval '1 millisecond'),
          last_failure_at = now(),
          last_error = 'Worker lost the claim during the final attempt — delivery marked failed.',
          updated_at = now()
        FROM deliveries d
        WHERE d.id = ANY(${reclaimedIdList}::uuid[])
          AND i.destination_id = d.destination_id
          AND i.status <> 'resolved'`;
    }
    return reclaimedIds.length;
  }

  private async claimBatch(limit: number): Promise<ClaimedRow[]> {
    if (limit <= 0) return [];
    // The lease is generated here, in application code, so the exact value
    // stored is the exact value used as the completion fence. (A
    // now()-based timestamp from Postgres carries microsecond precision
    // that a JS Date round-trip truncates, and the fence comparison would
    // silently fail.)
    const leaseExpiresAt = new Date(Date.now() + this.cfg.leaseMs);
    const rows = await this.db<ClaimedRow[]>`
      WITH due AS (
        SELECT d.id
        FROM deliveries d
        JOIN destinations dest ON dest.id = d.destination_id
        WHERE d.status IN ('pending', 'awaiting_retry')
          AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= now())
          AND dest.paused = false
        ORDER BY d.next_attempt_at ASC NULLS FIRST
        LIMIT ${limit}
        FOR UPDATE OF d SKIP LOCKED
      )
      UPDATE deliveries d
      SET status = 'in_flight'::delivery_status,
          claimed_at = now(),
          lease_expires_at = ${leaseExpiresAt},
          updated_at = now()
      FROM due, destinations dest, events e
      WHERE d.id = due.id AND dest.id = d.destination_id AND e.id = d.event_id
      RETURNING
        d.id, d.event_id, d.destination_id, d.attempt_count, d.cycle,
        d.max_attempts, d.lease_expires_at,
        dest.url AS dest_url, dest.headers AS dest_headers,
        dest.timeout_ms AS dest_timeout_ms, dest.concurrency_limit AS dest_concurrency,
        e.payload AS payload`;
    // postgres.js returns JSONB as strings — parse before use so the
    // payload is delivered verbatim (not double-encoded) and destination
    // headers apply as real headers.
    for (const row of rows) {
      if (typeof row.payload === "string") row.payload = JSON.parse(row.payload);
      if (typeof row.dest_headers === "string") {
        row.dest_headers = JSON.parse(row.dest_headers) as Record<string, string>;
      }
    }
    return rows;
  }

  private async releaseRows(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db`
      UPDATE deliveries
      SET status = CASE WHEN next_attempt_at IS NULL
              THEN 'pending'::delivery_status
              ELSE 'awaiting_retry'::delivery_status END,
          claimed_at = NULL,
          lease_expires_at = NULL,
          updated_at = now()
      WHERE id = ANY(${ids}::uuid[]) AND status = 'in_flight'`;
  }

  private startExecution(row: ClaimedRow, stats: SweepStats): void {
    const destKey = row.destination_id;
    this.globalInFlight++;
    this.destInFlight.set(destKey, (this.destInFlight.get(destKey) ?? 0) + 1);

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
      } finally {
        this.globalInFlight--;
        const n = (this.destInFlight.get(destKey) ?? 1) - 1;
        if (n <= 0) this.destInFlight.delete(destKey);
        else this.destInFlight.set(destKey, n);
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
    const terminal = outcome === "success" || outcome === "non_retryable" || exhausted;

    let nextDelayMs = 0;
    if (!terminal) {
      nextDelayMs = backoffDelayMs(this.cfg, attempt.attemptNumber);
      const retryAfter = parseRetryAfter(result.retryAfterMs, this.cfg.retryAfterCapMs);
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
        await noteSuccess(tx, row.destination_id, this.cfg.incidentQuietMs);
      } else if (terminal) {
        updated = await tx`
          UPDATE deliveries
          SET status = 'failed'::delivery_status,
              last_status_code = ${result.statusCode},
              last_error = ${exhausted
                ? `Retries exhausted — ${result.detail ?? "no response recorded"}`
                : result.detail},
              next_attempt_at = NULL,
              claimed_at = NULL,
              lease_expires_at = NULL,
              updated_at = now()
          WHERE id = ${row.id} AND lease_expires_at = ${lease}
          RETURNING id`;
        await noteFailure(tx, row.destination_id, updated[0]?.last_error ?? result.detail ?? "Delivery failed", {
          terminal: true,
          quietMs: this.cfg.incidentQuietMs,
        });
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
        await noteFailure(tx, row.destination_id, result.detail ?? "Delivery failed", {
          terminal: false,
          quietMs: this.cfg.incidentQuietMs,
        });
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
