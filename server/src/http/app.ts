import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { ingestRoutes } from "./ingest.js";
import { adminRoutes } from "./adminApi.js";
import { simulatorRoutes } from "./simulators.js";
import { uiRoutes } from "./uiApi.js";
import { accessRoutes } from "./access.js";
import {
  makeSweepPublisher,
  earliestDueMs,
  verifyQstashSignature,
} from "./sweepTrigger.js";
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
      redact: ["req.url", "req.headers.authorization", "req.headers.cookie"],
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
        done(Object.assign(error, { statusCode: 400 }), undefined);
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
    done(
      Object.assign(new Error("Content-Type must be application/json."), {
        statusCode: 415,
      }),
      undefined,
    );
  });

  app.register(cookie);
  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: "Not found." });
  });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    // Fastify's payload-too-large and bad-JSON errors get precise codes;
    // everything else is generic — no internals leak to clients.
    const statusCode = (err as FastifyError).statusCode;
    if (err.name === "ZodError")
      return reply.status(400).send({ error: "Invalid request parameters." });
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
  // authenticated by Upstash's callback signature — never by obscurity.
  // Registered at both the canonical path and the Vercel-rewritten path
  // so the same code serves local and deployed modes.
  const publisher = makeSweepPublisher(cfg);
  app.decorate("sweepPublisher", publisher);

  app.post("/api/worker/check", async (_req, reply) => {
    if (!publisher) return { driver: cfg.sweepTrigger, scheduled: false };
    const scheduled = await publisher.publishNow();
    if (!scheduled)
      return reply
        .status(503)
        .send({ error: "Could not wake the worker. Events remain stored." });
    return { driver: cfg.sweepTrigger, scheduled };
  });
  if (publisher && cfg.demoAccessCode) {
    app.post("/api/worker/setup", async () => ({
      scheduled: await publisher.ensureSchedule(),
    }));
  }

  const sweepHandler = async (
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply,
  ) => {
    if (cfg.sweepTrigger === "qstash") {
      const key = cfg.qstashCurrentSigningKey;
      if (!key)
        return reply.status(500).send({ error: "Sweep not configured." });
      const raw =
        typeof req.body === "string"
          ? req.body
          : JSON.stringify(req.body ?? "");
      const sig = req.headers["upstash-signature"] as string | undefined;
      const verified = verifyQstashSignature(
        sig,
        key,
        cfg.qstashNextSigningKey,
        raw,
      );
      if (!verified.ok) {
        return reply.status(401).send({ error: `Refused: ${verified.reason}` });
      }
    }

    const engine = new DeliveryEngine(db, cfg);
    const started = Date.now();
    let total = 0;
    // Refill free slots while slow requests are still running.
    while (Date.now() - started < 45_000) {
      const stats = await engine.sweepOnce();
      total += stats.claimed;
      if (!engine.inFlight && !stats.claimed) break;
      if (engine.inFlight) await engine.waitForSlot();
    }
    await engine.drain();
    const due = await earliestDueMs(db);
    if (due !== null && publisher && !(await publisher.scheduleNext(due))) {
      return reply.status(503).send({ error: "Retry scheduling unavailable." });
    }
    return { ok: true, claimed: total };
  };

  app.post("/internal/sweep", sweepHandler);
  app.post("/api/internal/sweep", sweepHandler);

  return app;
}
