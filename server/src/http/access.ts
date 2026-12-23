import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

/**
 * Demo access gate (production security, master prompt §10).
 *
 * When DEMO_ACCESS_CODE is set — always in the deployed demo — every
 * /api/* route except /api/health and /api/session requires the code,
 * presented as an HttpOnly session cookie (preferred, established by
 * POST /api/session) or an x-demo-code header. The code is never
 * embedded in frontend assets; the cookie value is an HMAC keyed by the
 * code itself, so a leaked cookie grants one demo session, not the code.
 *
 * When DEMO_ACCESS_CODE is unset (local development, tests) no gate
 * applies — documented limitation of dev mode, never of the deploy.
 *
 * Not hidden-button "authentication": the check is server-side on every
 * request, including mutations (replay, destinations, simulator modes,
 * playground send).
 */

const PUBLIC_API_ROUTES = new Set([
  "/api/health",
  "/api/session",
  // QStash authenticates via Ed25519 signature, not the demo code.
  "/api/internal/sweep",
  "/internal/sweep",
]);

const SESSION_COOKIE = "undropped_demo";
const SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60; // the evaluation window

function sessionToken(code: string): string {
  return createHmac("sha256", code).update("undropped-demo-session-v1").digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function hasValidAccess(code: string, provided: string | undefined): boolean {
  return safeEqual(code, provided ?? "");
}

export function accessRoutes(app: FastifyInstance, code: string | null): void {
  if (code === null) return; // dev mode: no gate

  app.addHook("preHandler", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    if (!url.startsWith("/api/") || PUBLIC_API_ROUTES.has(url)) return;

    const cookieHeader = req.headers.cookie ?? "";
    const cookieMatch = cookieHeader.match(new RegExp(`${SESSION_COOKIE}=([a-f0-9]+)`));
    const cookieToken = cookieMatch?.[1];
    const headerCode = req.headers["x-demo-code"];

    const valid =
      (cookieToken !== undefined && safeEqual(cookieToken, sessionToken(code))) ||
      (typeof headerCode === "string" && hasValidAccess(code, headerCode));

    if (!valid) {
      return reply.status(401).send({
        error: "Demo access code required.",
      });
    }
  });

  app.post("/api/session", async (req, reply) => {
    const body = (req.body ?? {}) as { code?: unknown };
    if (typeof body.code !== "string" || !hasValidAccess(code, body.code)) {
      return reply.status(401).send({ error: "Incorrect access code." });
    }
    reply.setCookie(SESSION_COOKIE, sessionToken(code), {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return { ok: true };
  });
}
