import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const DATABASE_URL = "postgres://invoice:invoice@localhost:5432/invoice_intake";

function captureConfigError(env: NodeJS.ProcessEnv): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected loadConfig to throw ConfigError");
}

describe("loadConfig", () => {
  it("applies the SPEC §14 defaults when only DATABASE_URL is set", () => {
    const config = loadConfig({ DATABASE_URL });

    expect(config).toEqual({
      port: 3000,
      databaseUrl: DATABASE_URL,
      llm: {
        provider: "anthropic",
        model: "claude-opus-5-5",
        effort: "medium",
        timeoutMs: 60_000,
        maxOutputTokens: 8_000,
        cache: true,
        anthropicApiKey: undefined,
      },
      promptVersion: undefined,
      amountTolerance: "0.00",
      logLevel: "info",
    });
  });

  it("parses explicit values", () => {
    const config = loadConfig({
      DATABASE_URL,
      PORT: "8080",
      LLM_PROVIDER: "fake",
      LLM_MODEL: "claude-sonnet-5-5",
      LLM_EFFORT: "low",
      LLM_TIMEOUT_MS: "30000",
      LLM_MAX_OUTPUT_TOKENS: "4000",
      LLM_CACHE: "false",
      PROMPT_VERSION: "extraction.v1",
      AMOUNT_TOLERANCE: "0.01",
      ANTHROPIC_API_KEY: "test-key",
      LOG_LEVEL: "debug",
    });

    expect(config.port).toBe(8080);
    expect(config.llm).toMatchObject({
      provider: "fake",
      model: "claude-sonnet-5-5",
      effort: "low",
      timeoutMs: 30_000,
      maxOutputTokens: 4_000,
      cache: false,
      anthropicApiKey: "test-key",
    });
    expect(config.promptVersion).toBe("extraction.v1");
    expect(config.amountTolerance).toBe("0.01");
    expect(config.logLevel).toBe("debug");
  });

  it.each([
    ["true", true],
    ["1", true],
    ["false", false],
    ["0", false],
  ])("parses LLM_CACHE=%s as %s", (raw, expected) => {
    expect(loadConfig({ DATABASE_URL, LLM_CACHE: raw }).llm.cache).toBe(expected);
  });

  it("allows a missing API key so the service can still start (SPEC §15)", () => {
    expect(loadConfig({ DATABASE_URL, ANTHROPIC_API_KEY: "" }).llm.anthropicApiKey).toBeUndefined();
  });

  it("treats an empty PROMPT_VERSION as unset", () => {
    expect(loadConfig({ DATABASE_URL, PROMPT_VERSION: "  " }).promptVersion).toBeUndefined();
  });

  it("requires DATABASE_URL", () => {
    const error = captureConfigError({});
    expect(error.issues.some((issue) => issue.startsWith("DATABASE_URL:"))).toBe(true);
  });

  it("rejects a non-postgres DATABASE_URL", () => {
    const error = captureConfigError({ DATABASE_URL: "mysql://localhost/db" });
    expect(error.issues.some((issue) => issue.startsWith("DATABASE_URL:"))).toBe(true);
  });

  it.each([
    ["LLM_CACHE", "yes"],
    ["LLM_PROVIDER", "openai"],
    ["LLM_EFFORT", "extreme"],
    ["PORT", "0"],
    ["PORT", "abc"],
    ["LLM_TIMEOUT_MS", "-5"],
    ["AMOUNT_TOLERANCE", "0.001"],
    ["AMOUNT_TOLERANCE", "-1"],
  ])("rejects invalid %s=%s", (name, value) => {
    const error = captureConfigError({ DATABASE_URL, [name]: value });
    expect(error.issues.some((issue) => issue.startsWith(`${name}:`))).toBe(true);
  });

  it("reports every invalid variable at once", () => {
    const error = captureConfigError({ LLM_CACHE: "maybe", PORT: "abc" });
    expect(error.issues.length).toBeGreaterThanOrEqual(3);
  });

  it("never includes variable values in error messages", () => {
    const secret = "sk-secret-value-123";
    const error = captureConfigError({ ANTHROPIC_API_KEY: secret, LLM_CACHE: secret });
    expect(error.message).not.toContain(secret);
  });
});
