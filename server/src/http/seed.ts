import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { uuidv7 } from "../db/ids.js";

/**
 * Idempotent playground seeding: the demo ingest endpoint and the three
 * simulator destinations. Every playground event is typed
 * `playground.*` and only the simulator destinations carry the matching
 * event filter, so synthetic traffic is isolated from any real
 * destinations a self-hoster configures.
 */
export async function ensurePlayground(db: Db, cfg: Config): Promise<void> {
  // Simulator behavior state (idempotent — tests truncate it).
  await db`
    INSERT INTO simulators (name, mode, recovered, delay_ms) VALUES
      ('sim-ok', 'ok', TRUE, 0),
      ('sim-fail', 'failing', FALSE, 0),
      ('sim-slow', 'slow', TRUE, 8000)
    ON CONFLICT (name) DO NOTHING`;

  await db`
    INSERT INTO ingest_endpoints (id, token, name)
    VALUES (${uuidv7()}, ${cfg.playgroundToken}, 'playground')
    ON CONFLICT (token) DO NOTHING`;

  const sims = [
    { name: "sim-ok", timeoutMs: 5000, concurrency: 5 },
    { name: "sim-fail", timeoutMs: 5000, concurrency: 5 },
    { name: "sim-slow", timeoutMs: 5000, concurrency: 5 },
  ];
  for (const sim of sims) {
    await db`
      INSERT INTO destinations (id, name, url, event_filter, timeout_ms, concurrency_limit)
      VALUES (${uuidv7()}, ${sim.name},
              ${`${cfg.publicBaseUrl}/simulators/${sim.name}`},
              'playground.', ${sim.timeoutMs}, ${sim.concurrency})
      ON CONFLICT (name) DO UPDATE SET
        url = EXCLUDED.url WHERE destinations.url <> EXCLUDED.url`;
  }
}
