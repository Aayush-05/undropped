import { loadEnvFile, loadConfig } from "./config.js";
import { createDb } from "./db/sql.js";
import { buildApp } from "./http/app.js";
import { ensurePlayground } from "./http/seed.js";

/**
 * HTTP server entry — ingestion + admin API only. The delivery engine
 * lives in the worker process (node dist/worker.js). Starting the server
 * does not run migrations: run `npm run migrate` first (deploy order is
 * SQL → server/worker → app).
 */
loadEnvFile();
const cfg = loadConfig();
const db = createDb(cfg.databaseUrl);
const app = await buildApp(db, cfg);

// Idempotent demo seeding: playground endpoint + simulator destinations.
await ensurePlayground(db, cfg);

await app.listen({ port: cfg.port, host: "0.0.0.0" });
console.log(`undropped server listening on :${cfg.port}`);

const shutdown = async () => {
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
