/**
 * Vercel function entry — the deployed undropped serverless app.
 *
 * One catch-all function serves every backend route (ingestion, admin
 * API, simulator targets, sweep trigger). Requests are dispatched into
 * the SAME Fastify app used by the local server and by the entire test
 * suite (via app.inject), so deployed behavior cannot drift from tested
 * behavior. Only the transport differs: Vercel hands us (req, res), we
 * translate faithfully.
 *
 * Non-API paths never reach this function — vercel.json rewrites
 * /ingest/* and /simulators/* under /api (the prefix is stripped below
 * before routing), everything else is either a static asset or the SPA.
 */

import { buildApp } from "../server/dist/http/app.js";
import { loadConfig } from "../server/dist/config.js";
import { createDb } from "../server/dist/db/sql.js";
import { ensurePlayground } from "../server/dist/http/seed.js";
import type { FastifyInstance } from "fastify";

let appPromise: Promise<FastifyInstance> | null = null;

async function getApp(): Promise<FastifyInstance> {
  if (appPromise) return appPromise;
  appPromise = (async () => {
    const cfg = loadConfig();
    const db = createDb(cfg.databaseUrl, { max: cfg.dbPoolSize });
    const app = await buildApp(db, cfg);
    // Idempotent demo seeding (playground endpoint + simulators).
    try {
      await ensurePlayground(db, cfg);
    } catch (err) {
      console.error("[boot] playground seeding failed:", err);
    }
    return app;
  })();
  return appPromise;
}

async function readBody(req: import("http").IncomingMessage): Promise<string | Buffer | undefined> {
  // Vercel pre-parses JSON bodies into req.body; reconstruct the raw
  // payload for the injector. Otherwise drain the raw stream.
  const pre = req.body;
  if (pre !== undefined && pre !== null) {
    return typeof pre === "string" ? pre : JSON.stringify(pre);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function stripApiPrefix(url: string): string {
  return url.replace(/^\/api(?=\/|$)/, "");
}

export default async function handler(
  req: import("http").IncomingMessage & { body?: unknown; query?: unknown },
  res: import("http").ServerResponse,
): Promise<void> {
  const app = await getApp();
  await app.ready();

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers[name] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  // The injector recomputes content length from the payload.
  delete headers["content-length"];
  delete headers["connection"];
  delete headers["host"];

  const payload = await readBody(req);
  const url = stripApiPrefix(req.url ?? "/");

  const result = await app.inject({
    method: req.method ?? "GET",
    url,
    headers,
    payload,
  });

  const responseHeaders: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(result.headers)) {
    if (value === undefined) continue;
    responseHeaders[name] = value;
  }

  res.writeHead(result.statusCode, responseHeaders);
  res.end(result.rawPayload);
}
