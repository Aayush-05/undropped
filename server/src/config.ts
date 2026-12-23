import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** Central configuration — every knob is an environment variable. */

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid ${name}: ${v}`);
  }
  return n;
}

export interface Config {
  databaseUrl: string;
  dbPoolSize: number;
  port: number;
  /** Backoff schedule in seconds between attempts (after attempt 1, 2, …). */
  retrySchedule: number[];
  maxAttempts: number;
  /** Jitter fraction: delay × (1 ± jitter/2). */
  jitter: number;
  destinationTimeoutMs: number;
  globalConcurrency: number;
  destinationConcurrency: number;
  /** An incident resolves after this much quiet with nothing unfinished. */
  incidentQuietMs: number;
  /** Public base URL of this server, used to seed simulator destinations. */
  publicBaseUrl: string;
  /** Ingest endpoint token used by the playground. */
  playgroundToken: string;
  /** Claim lease: how long an in-flight delivery is protected from reclaim. */
  leaseMs: number;
  pollIntervalMs: number;
  /** Maximum deliveries claimed per sweep. */
  sweepBatchSize: number;
  /** Cap on honored Retry-After values. */
  retryAfterCapMs: number;
  bodyLimitBytes: number;
  responseCapBytes: number;
  ingestPerMinutePerIp: number;
  /**
   * Local development and tests only: permit deliveries to loopback and
   * private networks. The deployed demo runs with this off plus an
   * allowlist of simulated destinations.
   */
  allowPrivateDestinationHosts: boolean;
  /**
   * "local": the standalone worker polls (dev/tests/Railway fallback).
   * "qstash": the deployed demo — the engine runs inside QStash-invoked
   * functions; ingest publishes wake-ups.
   */
  sweepTrigger: "local" | "qstash";
  /** Upstash QStash REST token (qstash mode only). */
  qstashToken: string | null;
  /** Upstash signing keys, current (+ optional next, for rotation). */
  qstashCurrentSigningKey: string | null;
  qstashNextSigningKey: string | null;
  /** Public URL QStash calls back to run the sweep. */
  sweepCallbackUrl: string | null;
  /** Server-side demo access code; unset in local dev. */
  demoAccessCode: string | null;
  /** QStash REST endpoint (EU region uses a different base URL). */
  qstashUrl: string | null;
}

export function loadConfig(): Config {
  return {
    databaseUrl:
      process.env.DATABASE_URL ?? "postgres://localhost:5432/undropped_dev",
    dbPoolSize: num("DB_POOL_SIZE", 10),
    port: num("PORT", 8787),
    retrySchedule: (process.env.RETRY_SCHEDULE ?? "2,4,8,16,32")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((s) => Number.isFinite(s) && s >= 0),
    maxAttempts: num("MAX_ATTEMPTS", 6),
    jitter: num("JITTER", 0.2),
    destinationTimeoutMs: num("DESTINATION_TIMEOUT_MS", 5000),
    globalConcurrency: num("GLOBAL_CONCURRENCY", 10),
    destinationConcurrency: num("DESTINATION_CONCURRENCY", 5),
    incidentQuietMs: num("INCIDENT_QUIET_MS", 60_000),
    publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://localhost:8787",
    playgroundToken: process.env.PLAYGROUND_ENDPOINT_TOKEN ?? "ep_demo_token",
    leaseMs: num("LEASE_MS", 90_000),
    pollIntervalMs: num("POLL_INTERVAL_MS", 250),
    sweepBatchSize: num("SWEEP_BATCH_SIZE", 50),
    retryAfterCapMs: num("RETRY_AFTER_CAP_MS", 60_000),
    bodyLimitBytes: num("BODY_LIMIT_BYTES", 262_144),
    responseCapBytes: num("RESPONSE_CAP_BYTES", 4096),
    ingestPerMinutePerIp: num("INGEST_PER_MINUTE_PER_IP", 120),
    allowPrivateDestinationHosts:
      process.env.ALLOW_PRIVATE_DESTINATION_HOSTS === "true",
    sweepTrigger: process.env.SWEEP_TRIGGER === "qstash" ? "qstash" : "local",
    qstashToken: process.env.QSTASH_TOKEN ?? null,
    qstashCurrentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY ?? null,
    qstashNextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY ?? null,
    sweepCallbackUrl: process.env.SWEEP_CALLBACK_URL ?? null,
    demoAccessCode: process.env.DEMO_ACCESS_CODE ?? null,
    qstashUrl: process.env.QSTASH_URL ?? "https://qstash.upstash.io",
  };
}

/** For tests and tools: load .env without adding a dependency. */
export function loadEnvFile(path = join(process.cwd(), ".env")): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const value = m[2].replace(/^["']|["']$/g, "");
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
