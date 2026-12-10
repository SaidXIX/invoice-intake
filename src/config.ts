import { z } from "zod";

/** Environment configuration (SPEC §14). Parsed once at startup; invalid config stops the process. */

const booleanFromEnv = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

const positiveIntFromEnv = z.coerce.number().int().positive();

const emptyAsUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const ConfigSchema = z.object({
  PORT: positiveIntFromEnv.max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  LLM_PROVIDER: z.enum(["anthropic", "fake"]).default("anthropic"),
  LLM_MODEL: z.string().min(1).default("claude-opus-5-5"),
  LLM_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  LLM_TIMEOUT_MS: positiveIntFromEnv.default(60_000),
  LLM_MAX_OUTPUT_TOKENS: positiveIntFromEnv.default(8_000),
  LLM_CACHE: booleanFromEnv.default(true),
  // Unset means "newest released template"; resolved by the prompt loader.
  PROMPT_VERSION: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  // Kept as a decimal string; money is never handled as a JS number (SPEC §8.2).
  AMOUNT_TOLERANCE: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/, "must be a non-negative decimal with at most 2 places")
    .default("0.00"),
  // Optional at startup: the service still serves /health without it (SPEC §15).
  ANTHROPIC_API_KEY: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

type ParsedEnv = z.infer<typeof ConfigSchema>;

export interface AppConfig {
  readonly port: number;
  readonly databaseUrl: string;
  readonly llm: {
    readonly provider: ParsedEnv["LLM_PROVIDER"];
    readonly model: string;
    readonly effort: ParsedEnv["LLM_EFFORT"];
    readonly timeoutMs: number;
    readonly maxOutputTokens: number;
    readonly cache: boolean;
    readonly anthropicApiKey: string | undefined;
  };
  readonly promptVersion: string | undefined;
  readonly amountTolerance: string;
  readonly logLevel: ParsedEnv["LOG_LEVEL"];
}

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

/**
 * Parses configuration from environment variables.
 * Error messages name the variable and the problem, never the value, so secrets cannot leak.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new ConfigError(issues);
  }

  const parsed = result.data;
  return {
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    llm: {
      provider: parsed.LLM_PROVIDER,
      model: parsed.LLM_MODEL,
      effort: parsed.LLM_EFFORT,
      timeoutMs: parsed.LLM_TIMEOUT_MS,
      maxOutputTokens: parsed.LLM_MAX_OUTPUT_TOKENS,
      cache: parsed.LLM_CACHE,
      anthropicApiKey: parsed.ANTHROPIC_API_KEY,
    },
    promptVersion: parsed.PROMPT_VERSION,
    amountTolerance: parsed.AMOUNT_TOLERANCE,
    logLevel: parsed.LOG_LEVEL,
  };
}
