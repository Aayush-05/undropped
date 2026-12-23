import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/sql.js";
import { ingestRoutes } from "./ingest.js";
import { adminRoutes } from "./adminApi.js";
import { simulatorRoutes } from "./simulators.js";
import { uiRoutes } from "./uiApi.js";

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
  app.addContentTypeParser("*", (_req, _body, done) => {
    done(
      new Error("Content-Type must be application/json."),
      undefined,
    );
  });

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

  return app;
}
