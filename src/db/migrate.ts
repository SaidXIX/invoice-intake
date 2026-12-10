import { loadConfig } from "../config.js";
import { runMigrations } from "./migrations.js";
import { createPool } from "./pool.js";

/** CLI: `npm run migrate`. Prints versions only, never the connection string. */
async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  try {
    const applied = await runMigrations(pool);
    console.log(applied.length === 0 ? "Database is up to date." : `Applied migrations: ${applied.join(", ")}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Migration failed.");
  process.exitCode = 1;
});
