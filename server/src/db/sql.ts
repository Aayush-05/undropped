import postgres from "postgres";

/**
 * Small postgres.js factory. Prepared statements are disabled because the
 * deployed demo connects through Supabase's transaction-mode pooler
 * (pgbouncer), which does not support them. Dev and tests use the same
 * settings, so behavior never differs between environments.
 */
export function createDb(url: string, opts: { max?: number } = {}) {
  const sql = postgres(url, {
    prepare: false,
    max: opts.max ?? 10,
    idle_timeout: 20,
    connect_timeout: 10,
  });
  return sql;
}

export type Db = ReturnType<typeof createDb>;

/** Truncate every table between tests — fast, and honest about isolation. */
export async function truncateAll(db: Db): Promise<void> {
  await db.unsafe(`TRUNCATE TABLE
    attempts, deliveries, events, destinations, ingest_endpoints,
    incidents, simulators
    RESTART IDENTITY CASCADE`);
}
