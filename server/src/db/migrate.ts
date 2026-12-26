import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createDb } from "./sql.js";
import { loadEnvFile } from "../config.js";

/**
 * Minimal migration runner: applies server/migrations/*.sql in name order,
 * each inside its own transaction, tracked in _migrations. A session
 * advisory lock serializes concurrent deployments so two builds can
 * never interleave migrations on the same database.
 */
const MIGRATION_LOCK_KEY = 7612024;

export async function runMigrations(databaseUrl: string): Promise<void> {
  const db = createDb(databaseUrl, { max: 1 });
  const dir = join(import.meta.dirname, "../../migrations");
  if (!existsSync(dir)) throw new Error(`migrations dir not found: ${dir}`);

  await db.unsafe("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
  try {
    await db`CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;

    const applied = new Set(
      (await db<{ name: string }[]>`SELECT name FROM _migrations`).map(
        (r) => r.name,
      ),
    );
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const text = readFileSync(join(dir, file), "utf8");
      console.log(`applying ${file}`);
      await db.begin(async (tx) => {
        await tx.unsafe(text);
        await tx`INSERT INTO _migrations (name) VALUES (${file})`;
      });
    }
    console.log(
      applied.size === 0 && files.length === 0
        ? "no migrations to apply"
        : "migrations up to date",
    );
  } finally {
    await db.unsafe("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
    await db.end();
  }
}

// CLI entry (npm run migrate).
if (
  process.argv[1] &&
  import.meta.dirname + "/migrate.js" === process.argv[1]
) {
  loadEnvFile();
  await runMigrations(
    process.env.DATABASE_URL ?? "postgres://localhost:5432/undropped_dev",
  );
}
