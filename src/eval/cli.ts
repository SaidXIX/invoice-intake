import { parseArgs } from "node:util";
import { z } from "zod";
import { loadConfig } from "../config.js";
import { runMigrations } from "../db/migrations.js";
import { createPool, type Pool } from "../db/pool.js";
import { PgInvoiceRepository } from "../db/repository.js";
import { AnthropicProvider } from "../llm/anthropic.js";
import { formatReport } from "./report.js";
import { EvalSetupError, loadSamples, runEval, summarizeEval } from "./run.js";

/** `npm run eval [-- --samples <dir>] [-- --no-persist]` (SPEC §10.1). Calls the real provider: costs money. */
const ArgsSchema = z.object({
  samples: z.string().min(1).default("samples"),
  "no-persist": z.boolean().default(false),
});

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { samples: { type: "string" }, "no-persist": { type: "boolean" } },
    strict: true,
  });
  const args = ArgsSchema.parse(values);
  const config = loadConfig();
  if (config.llm.provider !== "anthropic") {
    throw new EvalSetupError(`LLM_PROVIDER=${config.llm.provider} is for tests only; use "anthropic".`);
  }
  if (config.llm.anthropicApiKey === undefined) {
    throw new EvalSetupError("ANTHROPIC_API_KEY is not set.");
  }

  const samples = await loadSamples(args.samples);
  let pool: Pool | null = null;
  try {
    if (!args["no-persist"]) {
      pool = createPool(config.databaseUrl);
      try {
        await runMigrations(pool);
      } catch (error) {
        throw new EvalSetupError("Cannot reach the database (use --no-persist to run without it).", { cause: error });
      }
    }

    console.error(`Processing ${samples.length} invoices with ${config.llm.model}, one at a time...`);
    const results = await runEval(samples, {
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
      repository: pool === null ? null : new PgInvoiceRepository(pool),
      onInvoiceDone: (result) => console.error(`  ${result.file}  ${result.actual.status}`),
    });

    console.log(`\n${formatReport(summarizeEval(results))}`);
  } finally {
    await pool?.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `Eval failed: ${error.message}` : "Eval failed.");
  process.exitCode = 1;
});
