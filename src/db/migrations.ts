import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "./pool.js";

/** Numbered SQL files, applied in order and recorded in `schema_migrations` (SPEC §9.2). */
const MIGRATION_FILE = /^(\d{3}_[a-z0-9_]+)\.sql$/;
const DEFAULT_MIGRATIONS_DIR = new URL("./migrations/", import.meta.url);

/** Serializes concurrent runners (for example two app instances starting together). */
const MIGRATION_LOCK_KEY = 72_019_463_151;

export interface Migration {
  readonly version: string;
  readonly sql: string;
}

/** Lists migration files in a directory URL (must end with "/"), sorted by version. */
export async function listMigrations(directory: URL = DEFAULT_MIGRATIONS_DIR): Promise<Migration[]> {
  const names = (await readdir(directory)).filter((name) => MIGRATION_FILE.test(name)).sort();
  return Promise.all(
    names.map(async (name) => ({
      version: name.replace(/\.sql$/, ""),
      sql: await readFile(new URL(name, directory), "utf8"),
    })),
  );
}

/**
 * Applies pending migrations, each in its own transaction, under an advisory lock.
 * Safe to run any number of times. Returns the versions applied by this call.
 */
export async function runMigrations(pool: Pool, directory: URL = DEFAULT_MIGRATIONS_DIR): Promise<string[]> {
  const migrations = await listMigrations(directory);
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version    text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = await client.query<{ version: string }>("SELECT version FROM schema_migrations");
    const appliedBefore = new Set(done.rows.map((row) => row.version));

    const applied: string[] = [];
    for (const migration of migrations) {
      if (appliedBefore.has(migration.version)) continue;
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [migration.version]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${migration.version} failed`, { cause: error });
      }
      applied.push(migration.version);
    }
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
