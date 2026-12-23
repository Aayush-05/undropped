import { beforeEach, describe, expect, it } from "vitest";
import { createHash, createSign, createPublicKey, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { buildTestApp, ingestOne, loadConfig, resetTables, seedEndpoint, startDestination, testDb } from "./helpers.js";
import { verifyQstashSignature } from "../src/http/sweepTrigger.js";
import type { Db } from "../src/db/sql.js";

/**
 * Production security gate — the demo access code. These tests run the
 * app exactly as the deployment will: DEMO_ACCESS_CODE set.
 */

const CODE = "test-demo-code-42";

let db: Db;
let gatedApp: Awaited<ReturnType<typeof buildTestApp>>;

beforeEach(async () => {
  db = await testDb();
  await resetTables(db);
  gatedApp = await buildTestApp(db, { demoAccessCode: CODE });
});

describe("access gate", () => {
  it("rejects every protected /api route without credentials", async () => {
    for (const path of [
      "/api/overview",
      "/api/events?limit=5",
      "/api/incidents",
      "/api/destinations",
      "/api/simulators",
    ]) {
      const res = await gatedApp.app.inject({ method: "GET", url: path });
      expect(res.statusCode, path).toBe(401);
      expect((res.json() as { error: string }).error).toBe(
        "Demo access code required.",
      );
    }
    // Mutations are gated too — hiding frontend buttons is not auth.
    const replay = await gatedApp.app.inject({
      method: "POST",
      url: "/api/deliveries/00000000-0000-0000-0000-000000000000/replay",
    });
    expect(replay.statusCode).toBe(401);
    const mode = await gatedApp.app.inject({
      method: "POST",
      url: "/api/simulators/sim-fail/mode",
      payload: { recovered: true },
    });
    expect(mode.statusCode).toBe(401);
  });

  it("keeps health public (liveness) and rejects wrong codes", async () => {
    const health = await gatedApp.app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);

    const session = await gatedApp.app.inject({
      method: "POST",
      url: "/api/session",
      payload: { code: "wrong-code" },
    });
    expect(session.statusCode).toBe(401);

    const sessionOk = await gatedApp.app.inject({
      method: "POST",
      url: "/api/session",
      payload: { code: CODE },
    });
    expect(sessionOk.statusCode).toBe(200);
    const cookie = sessionOk.headers["set-cookie"] as string;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    // The cookie carries an HMAC of the code, not the code itself.
    expect(cookie).not.toContain(CODE);
  });

  it("admits the session cookie and the x-demo-code header", async () => {
    // Header form
    const viaHeader = await gatedApp.app.inject({
      method: "GET",
      url: "/api/overview",
      headers: { "x-demo-code": CODE },
    });
    expect(viaHeader.statusCode).toBe(200);

    // Cookie form (established by /api/session)
    const session = await gatedApp.app.inject({
      method: "POST",
      url: "/api/session",
      payload: { code: CODE },
    });
    const setCookie = (session.headers["set-cookie"] as string).split(";")[0]!;
    const viaCookie = await gatedApp.app.inject({
      method: "GET",
      url: "/api/overview",
      headers: { cookie: setCookie },
    });
    expect(viaCookie.statusCode).toBe(200);

    // A forged cookie (random hex) is rejected
    const viaForged = await gatedApp.app.inject({
      method: "GET",
      url: "/api/overview",
      headers: { cookie: "undropped_demo=" + "f".repeat(64) },
    });
    expect(viaForged.statusCode).toBe(401);
  });

  it("leaves ingestion public — the product function — with rate limits", async () => {
    const token = await seedEndpoint(db);
    const res = await gatedApp.app.inject({
      method: "POST",
      url: `/ingest/${token}`,
      headers: { "content-type": "application/json" },
      payload: { type: "open.to.all" },
    });
    expect(res.statusCode).toBe(202);
  });
});

describe("qstash sweep signature", () => {
  // A locally generated Ed25519 pair, mirroring Upstash signing keys.
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubB64 = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
  function sign(rawBody: string, expOffsetSeconds = 60): string {
    const header = Buffer.from(
      JSON.stringify({ alg: "EdDSA", typ: "JWT" }),
    ).toString("base64url");
    const bodyHash = createHash("sha256").update(rawBody, "utf8").digest("base64");
    const payload = Buffer.from(
      JSON.stringify({
        iss: "Upstash",
        sub: "sweep",
        exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
        iat: Math.floor(Date.now() / 1000),
        body: bodyHash,
      }),
    ).toString("base64url");
    const sig = cryptoSign(null, Buffer.from(`${header}.${payload}`), privateKey);
    return `${header}.${payload}.${sig.toString("base64url")}`;
  }
  void createSign;
  void createPublicKey;

  it("accepts a valid signature over the exact body", () => {
    const token = sign("sweep");
    const r = verifyQstashSignature(token, pubB64, null, "sweep");
    expect(r.ok).toBe(true);
  });

  it("rejects tampered bodies, wrong keys, expiry, and missing tokens", () => {
    const token = sign("sweep");
    expect(verifyQstashSignature(token, pubB64, null, "tampered").ok).toBe(false);
    const otherKey = generateKeyPairSync("ed25519").publicKey
      .export({ format: "der", type: "spki" }).subarray(12).toString("base64");
    expect(verifyQstashSignature(token, otherKey, null, "sweep").ok).toBe(false);
    expect(verifyQstashSignature(sign("sweep", -60), pubB64, null, "sweep").ok).toBe(false);
    expect(verifyQstashSignature(undefined, pubB64, null, "sweep").ok).toBe(false);
    expect(verifyQstashSignature("not.a.jwt", pubB64, null, "sweep").ok).toBe(false);
  });

  it("the sweep route refuses unsigned invocations in qstash mode", async () => {
    const qstash = await buildTestApp(db, {
      sweepTrigger: "qstash",
      qstashCurrentSigningKey: pubB64,
      sweepCallbackUrl: "https://example.test/sweep",
    });
    const refused = await qstash.app.inject({
      method: "POST",
      url: "/internal/sweep",
      payload: "sweep",
    });
    expect(refused.statusCode).toBe(401);
    expect((refused.json() as { error: string }).error).toContain("Missing");

    const accepted = await qstash.app.inject({
      method: "POST",
      url: "/internal/sweep",
      headers: { "upstash-signature": sign("sweep"), "content-type": "text/plain" },
      payload: "sweep",
    });
    expect(accepted.statusCode).toBe(200);
    expect((accepted.json() as { ok: boolean }).ok).toBe(true);
  });
});

void ingestOne;
void startDestination;
void loadConfig;
