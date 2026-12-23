/**
 * Vercel function entry — the deployed undropped serverless app.
 *
 * One function serves every backend route. All /api/* paths are rewritten
 * here by vercel.json; /ingest/*, /simulators/*, /internal/* are rewritten
 * under /api first. The function dispatches into the SAME Fastify app used
 * by the local server and the entire test suite, so deployed behavior
 * cannot drift from tested behavior.
 */

import { buildApp } from "../server/dist/http/app.js";
import { loadConfig } from "../server/dist/config.js";
import { createDb } from "../server/dist/db/sql.js";
import { ensurePlayground } from "../server/dist/http/seed.js";

let appPromise = null;

async function getApp() {
  if (appPromise) return appPromise;
  appPromise = (async () => {
    const cfg = loadConfig();
    const db = createDb(cfg.databaseUrl, { max: cfg.dbPoolSize });
    const app = await buildApp(db, cfg);
    try {
      await ensurePlayground(db, cfg);
    } catch (err) {
      console.error("[boot] playground seeding failed:", err);
    }
    return app;
  })();
  return appPromise;
}

export default async function handler(req, res) {
  const app = await getApp();
  await app.ready();

  // Vercel rewrites preserve the original URL the client requested.
  // For rewrites where the original path matters (ingest, simulators,
  // internal), we restore the canonical path before routing.
  const originalPath = req.headers["x-vercel-original-path"] || req.url;
  req.url = originalPath;

  // Fastify's native router handles raw (req, res) directly.
  app.routing(req, res);
}
