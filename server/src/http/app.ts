import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { ingestRoutes } from "./ingest.js";
import { adminRoutes } from "./adminApi.js";
import { simulatorRoutes } from "./simulators.js";
import { uiRoutes } from "./uiApi.js";
import { accessRoutes } from "./access.js";
import { makeSweepPublisher, earliestDueMs, verifyQstashSignature } from "./sweepTrigger.js";
import { DeliveryEngine } from "../engine/sweep.js";

/**
 * HTTP server: ingestion + admin API. The delivery engine is deliberately
 * NOT embedded — it runs in the worker process (or the deployed demo's
 * QStash-callback function in M6). Ingestion acknowledges only after the
 * event-and-deliveries transaction commits.
 */
export async function buildApp(db: Db, cfg: Config): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      // No payload contents in logs.
      redact: ["req.headers.authorization", "req.headers.cookie"],
    },
    bodyLimit: cfg.bodyLimitBytes,
  });

  // Only JSON bodies are accepted. Payload size is enforced by Fastify
  // (413) before this parser runs.
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        done(null, JSON.parse(body as string));
      } catch (err) {
        const error =
          err instanceof SyntaxError
            ? new Error("Body is not valid JSON.")
            : (err as Error);
        done(error, undefined);
      }
    },
  );

  app.addContentTypeParser("*", { parseAs: "string" }, (req, body, done) => {
    if (req.url.includes("internal/sweep")) {
      // The QStash callback body stays a raw string for signature
      // verification (matches both /internal/sweep and /api/internal/sweep).
      done(null, body as string);
      return;
    }
    done(new Error("Content-Type must be application/json."), undefined);
  });

  app.register(cookie);
  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: "Not found." });
  });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    // Fastify's payload-too-large and bad-JSON errors get precise codes;
    // everything else is generic — no internals leak to clients.
    const statusCode = (err as FastifyError).statusCode;
    if (statusCode === 413) {
      return reply.status(413).send({
        error: `Payload exceeds the ${cfg.bodyLimitBytes} byte limit.`,
      });
    }
    if (statusCode === 400 || statusCode === 415) {
      return reply.status(statusCode).send({ error: err.message });
    }
    if (statusCode === 429) {
      return reply.status(429).send({ error: "Too many requests." });
    }
    req.log.error(err);
    return reply.status(500).send({ error: "Internal error." });
  });

  ingestRoutes(app, db, cfg);
  adminRoutes(app, db, cfg);
  simulatorRoutes(app, db);
  uiRoutes(app, db, cfg);
  accessRoutes(app, cfg.demoAccessCode);

  // QStash-triggered sweep (production execution model). The route is
  // authenticated by Upstash's Ed25519 signature — never by obscurity.
  // Registered at both the canonical path and the Vercel-rewritten path
  // so the same code serves local and deployed modes.
  const publisher = makeSweepPublisher(cfg);
  const engine = new DeliveryEngine(db, cfg);

  const sweepHandler = async (req: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) => {
    if (cfg.sweepTrigger === "qstash") {
      const key = cfg.qstashCurrentSigningKey;
      if (!key) return reply.status(500).send({ error: "Sweep not configured." });
      const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? "");
      const sig = req.headers["upstash-signature"] as string | undefined;
      console.log(`[sweep] callback received: sig=${sig ? sig.substring(0, 20) + "..." : "MISSING"} body=${raw.substring(0, 30)}`);
      const verified = verifyQstashSignature(sig, key, cfg.qstashNextSigningKey, raw);
      if (!verified.ok) {
        console.log(`[sweep] signature rejected: ${verified.reason}`);
        return reply.status(401).send({ error: `Refused: ${verified.reason}` });
      }
      console.log("[sweep] signature verified, running sweep");
    }

    // Run available work within the function's time budget. Anything
    // left stays in Postgres; the next wake-up or the janitor claims it.
    const started = Date.now();
    let total = 0;
    for (;;) {
      const stats = await engine.sweepOnce();
      total += stats.claimed;
      if (stats.claimed === 0 || Date.now() - started > 50_000) break;
      if (!engine.hasCapacity()) break;
    }
    await engine.drain();

    // Precise follow-up at the earliest due time, when within horizon.
    const due = await earliestDueMs(db);
    if (due !== null && publisher) {
      await publisher.scheduleNext(due);
    }
    return { ok: true, claimed: total };
  };

  app.post("/internal/sweep", sweepHandler);
  app.post("/api/internal/sweep", sweepHandler);

  // Ingest and playground sends publish an immediate, deduplicated
  // wake-up so accepted events are processed within seconds.
  if (publisher) {
    app.addHook("onResponse", async (req) => {
      const url = req.url.split("?")[0]!;
      const status = (req as { statusCode?: number }).statusCode ?? 0;
      const isTrigger =
        req.method === "POST" &&
        status >= 200 &&
        status < 300 &&
        (url.startsWith("/ingest/") || url === "/api/playground/send");
      if (isTrigger) {
        await publisher.publishNow();
      }
    });
  }

  return app;
}
