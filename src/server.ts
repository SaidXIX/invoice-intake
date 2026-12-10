import { loadConfig } from "./config.js";
import { runMigrations } from "./db/migrations.js";
import { createPool } from "./db/pool.js";
import { PgInvoiceRepository } from "./db/repository.js";
import { buildApp } from "./http/app.js";
import { AnthropicProvider } from "./llm/anthropic.js";

/** Process entry point: config, migrations, then the HTTP server (SPEC §9.2, §14, §15). */
async function main(): Promise<void> {
  const config = loadConfig();
  if (config.llm.provider !== "anthropic") {
    // The fake provider replays scripted steps and exists for tests only.
    throw new Error(`LLM_PROVIDER=${config.llm.provider} is for tests only; use "anthropic".`);
  }

  const pool = createPool(config.databaseUrl);
  const applied = await runMigrations(pool);

  const app = buildApp({
    processDeps: {
      provider: new AnthropicProvider({
        apiKey: config.llm.anthropicApiKey,
        model: config.llm.model,
        effort: config.llm.effort,
        timeoutMs: config.llm.timeoutMs,
      }),
      settings: {
        promptVersion: config.promptVersion,
        cache: config.llm.cache,
        maxOutputTokens: config.llm.maxOutputTokens,
        amountTolerance: config.amountTolerance,
      },
    },
    repository: new PgInvoiceRepository(pool),
    checkDatabase: async () => {
      await pool.query("SELECT 1");
    },
    logger: { level: config.logLevel },
  });

  app.log.info({ applied_migrations: applied }, "Migrations complete");
  if (config.llm.anthropicApiKey === undefined) {
    app.log.warn("ANTHROPIC_API_KEY is not set; extraction requests will return 503.");
  }

  const shutdown = async (): Promise<void> => {
    await app.close();
    await pool.end();
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      shutdown().catch(() => (process.exitCode = 1));
    });
  }

  await app.listen({ host: "0.0.0.0", port: config.port });
}

main().catch((error: unknown) => {
  // Config errors name variables, never values; other startup errors carry no secrets.
  console.error(error instanceof Error ? error.message : "Startup failed.");
  process.exit(1);
});
