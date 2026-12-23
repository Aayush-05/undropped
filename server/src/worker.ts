import { loadEnvFile, loadConfig } from "./config.js";
import { createDb } from "./db/sql.js";
import { DeliveryEngine } from "./engine/sweep.js";

/**
 * Worker entry — the standalone delivery driver. The same DeliveryEngine
 * core will be invoked by the deployed demo's QStash-callback function
 * (M6); Postgres is the only source of truth in both modes.
 *
 * Loop shape: poll → sweep (which starts executions without awaiting
 * slow ones) → poll again. Overlapping sweeps are safe: claims use
 * FOR UPDATE SKIP LOCKED and leases fence completions.
 */
loadEnvFile();
const cfg = loadConfig();
const db = createDb(cfg.databaseUrl);
const engine = new DeliveryEngine(db, cfg);

let running = true;
process.on("SIGTERM", () => {
  running = false;
});
process.on("SIGINT", () => {
  running = false;
});

console.log(
  `undropped worker: global=${cfg.globalConcurrency} per-destination=${cfg.destinationConcurrency} ` +
    `lease=${cfg.leaseMs}ms backoff=${cfg.retrySchedule.join(",")}s max-attempts=${cfg.maxAttempts}`,
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let sweepErrors = 0;
while (running) {
  try {
    if (engine.hasCapacity()) {
      const stats = await engine.sweepOnce();
      if (stats.claimed > 0 || stats.reclaimed > 0) {
        console.log(
          `sweep: claimed=${stats.claimed} deferred=${stats.deferred} ` +
            `delivered=${stats.delivered} retry=${stats.retryScheduled} ` +
            `failed=${stats.failed} reclaimed=${stats.reclaimed} raced=${stats.raced}`,
        );
      }
      sweepErrors = 0;
    }
  } catch (err) {
    sweepErrors++;
    console.error(
      `[worker] sweep failed (${sweepErrors}):`,
      err instanceof Error ? err.message : err,
    );
    if (sweepErrors > 10) {
      console.error("[worker] too many consecutive failures; backing off");
      await sleep(5000);
    }
  }
  await sleep(cfg.pollIntervalMs);
}

console.log("[worker] shutting down; draining in-flight deliveries…");
await engine.drain();
await db.end();
console.log("[worker] stopped cleanly");
