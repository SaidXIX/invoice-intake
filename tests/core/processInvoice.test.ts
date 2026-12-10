import { describe, expect, it } from "vitest";
import { InvalidInputError, LlmFailedError, LlmUnavailableError } from "../../src/core/errors.js";
import {
  processInvoice,
  type ProcessInvoiceDeps,
  type ProcessInvoiceOutcome,
} from "../../src/core/processInvoice.js";
import { InvoiceExtractionResultSchema, MAX_INVOICE_TEXT_LENGTH } from "../../src/core/schema.js";
import { FakeLlmProvider, type FakeStep } from "../../src/llm/fake.js";
import { loadExtractionPrompt } from "../../src/prompts/index.js";
import { invoiceDraft, SYNTHETIC_INVOICE_TEXT } from "../helpers/invoice.js";

const USAGE = { inputTokens: 400, outputTokens: 700, cacheReadInputTokens: 1600, cacheCreationInputTokens: 0 };

/** A clock that advances 10 ms per call. */
function steppingClock(): () => number {
  let tick = 0;
  return () => (tick += 10);
}

function setup(steps: readonly FakeStep[], settings: Partial<ProcessInvoiceDeps["settings"]> = {}) {
  const provider = new FakeLlmProvider(steps);
  const deps: ProcessInvoiceDeps = {
    provider,
    settings: { cache: true, maxOutputTokens: 8000, amountTolerance: "0.00", ...settings },
    now: steppingClock(),
  };
  return { provider, deps };
}

function expectProcessed(outcome: ProcessInvoiceOutcome) {
  if (outcome.kind !== "processed") throw new Error(`expected processed, got ${JSON.stringify(outcome.failure.error)}`);
  return outcome;
}

function expectFailed(outcome: ProcessInvoiceOutcome) {
  if (outcome.kind !== "failed") throw new Error("expected failed outcome");
  return outcome;
}

describe("processInvoice: success", () => {
  it("returns an accepted result in the public shape", async () => {
    const { deps } = setup([{ output: invoiceDraft(), usage: USAGE, model: "claude-opus-5-5" }]);
    const { result, audit } = expectProcessed(
      await processInvoice({ text: SYNTHETIC_INVOICE_TEXT, source_name: "a.txt" }, deps),
    );

    expect(InvoiceExtractionResultSchema.parse(result)).toEqual(result);
    expect(result).toMatchObject({
      status: "accepted",
      rejection_reason: null,
      rejection_reasons: [],
      supplier_name: "Acme Supplies Ltd",
      invoice_number: "A-100",
      invoice_date: "2026-05-04",
      invoice_date_raw: "2026-05-04",
      currency: "EUR",
      total: 230,
      tax_amount: 30,
      line_items: [
        { description: "Widget", quantity: 2, unit_price: 50, amount: 100 },
        { description: "Service", quantity: 1, unit_price: 100, amount: 100 },
      ],
      warnings: [],
      source_name: "a.txt",
      external_id: null,
    });
    expect(audit.sourceText).toBe(SYNTHETIC_INVOICE_TEXT);
    expect(audit.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(audit.llmOutput).toEqual(invoiceDraft());
  });

  it("reports metadata with token usage and cost", async () => {
    const { deps } = setup([{ output: invoiceDraft(), usage: USAGE, model: "claude-opus-5-5" }]);
    const { result } = expectProcessed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(result.processing_metadata).toEqual({
      provider: "fake",
      model: "claude-opus-5-5",
      prompt_version: "extraction.v1",
      attempts: 1,
      duration_ms: 10,
      llm_duration_ms: 0,
      token_usage: { input_tokens: 400, output_tokens: 700, cache_read_input_tokens: 1600, cache_creation_input_tokens: 0 },
      // 400×4 + 700×20 + 1600×0.20 = 15 920 per million tokens
      estimated_cost_usd: 0.01592,
      // 2000×4 + 700×20 = 22 000
      cost_without_cache_usd: 0.022,
    });
  });

  it("omits cost and absent usage fields when they are unknown", async () => {
    const { deps } = setup([{ output: invoiceDraft(), usage: { outputTokens: 5 }, model: "unpriced-model" }]);
    const { result } = expectProcessed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(result.processing_metadata.token_usage).toEqual({ output_tokens: 5 });
    expect(result.processing_metadata).not.toHaveProperty("estimated_cost_usd");
    expect(result.processing_metadata).not.toHaveProperty("cost_without_cache_usd");
  });

  it("sends the versioned prompt and the wrapped invoice to the provider", async () => {
    const { provider, deps } = setup([{ output: invoiceDraft() }], { cache: false, maxOutputTokens: 1234 });
    await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps);

    const prompt = loadExtractionPrompt("extraction.v1");
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toEqual({
      systemPrompt: prompt.systemPrompt,
      schemaName: prompt.schemaName,
      jsonSchema: prompt.jsonSchema,
      userContent: `<invoice>\n${SYNTHETIC_INVOICE_TEXT}\n</invoice>`,
      cache: false,
      maxOutputTokens: 1234,
    });
  });

  it("passes an abort signal through", async () => {
    const { provider, deps } = setup([{ output: invoiceDraft() }]);
    const controller = new AbortController();
    await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps, { signal: controller.signal });
    expect(provider.requests[0]?.signal).toBe(controller.signal);
  });

  it("normalizes a BOM and CRLF line endings before extraction", async () => {
    const { provider, deps } = setup([{ output: invoiceDraft() }]);
    const crlf = `﻿${SYNTHETIC_INVOICE_TEXT.replace(/\n/g, "\r\n")}`;
    const { audit } = expectProcessed(await processInvoice({ text: crlf }, deps));
    expect(audit.sourceText).toBe(SYNTHETIC_INVOICE_TEXT);
    expect(provider.requests[0]?.userContent).not.toContain("\r");
  });
});

describe("processInvoice: rejections", () => {
  it("rejects a total mismatch and keeps the stated total", async () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace("Total EUR 230.00", "Total EUR 330.00");
    const { deps } = setup([{ output: invoiceDraft({ total: { raw: "EUR 330.00", value: "330.00" } }) }]);
    const { result } = expectProcessed(await processInvoice({ text }, deps));
    expect(result.status).toBe("rejected");
    expect(result.total).toBe(330);
    expect(result.rejection_reasons.map((r) => r.code)).toEqual(["TOTAL_MISMATCH"]);
    expect(result.rejection_reason).toBe("Line items plus tax (230.00) do not equal the stated total (330.00).");
  });

  it("rejects an impossible date as INVALID_INVOICE_DATE and keeps the date text", async () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace("2026-05-04", "31/02/2026");
    const draft = invoiceDraft({
      invoice_date: { raw: "31/02/2026", year: 2026, month: 2, day: 31, order_assumed: "DMY", ambiguous: false },
    });
    const { deps } = setup([{ output: draft }]);
    const { result } = expectProcessed(await processInvoice({ text }, deps));
    expect(result).toMatchObject({ status: "rejected", invoice_date: null, invoice_date_raw: "31/02/2026" });
    expect(result.rejection_reasons.map((r) => r.code)).toEqual(["INVALID_INVOICE_DATE"]);
  });

  it("applies the tolerance from settings", async () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace("Total EUR 230.00", "Total EUR 230.01");
    const draft = invoiceDraft({ total: { raw: "EUR 230.01", value: "230.01" } });
    const strict = setup([{ output: draft }]);
    const lenient = setup([{ output: draft }], { amountTolerance: "0.01" });
    expect(expectProcessed(await processInvoice({ text }, strict.deps)).result.status).toBe("rejected");
    expect(expectProcessed(await processInvoice({ text }, lenient.deps)).result.status).toBe("accepted");
  });

  it("returns warnings such as the dollar-sign assumption", async () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace(/EUR /g, "$ ");
    const { deps } = setup([{ output: invoiceDraft({ currency: { raw: "$", iso: "USD" } }) }]);
    const { result } = expectProcessed(await processInvoice({ text }, deps));
    expect(result.currency).toBe("USD");
    expect(result.warnings.map((w) => w.code)).toEqual(["currency_assumed_usd"]);
  });
});

describe("processInvoice: LLM failures", () => {
  it("returns a refusal as LLM_FAILED / refused, keeping usage and cost", async () => {
    const { provider, deps } = setup([{ rawText: "", stopReason: "refusal", usage: USAGE, model: "claude-opus-5-5" }]);
    const { failure, audit } = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(failure.error).toMatchObject({ code: "LLM_FAILED", reason: "refused" });
    expect(failure.processing_metadata.token_usage?.output_tokens).toBe(700);
    expect(failure.processing_metadata.estimated_cost_usd).toBe(0.01592);
    expect(audit.llmOutput).toBe("");
    expect(provider.requests).toHaveLength(1);
  });

  it("treats a reply cut off at max_tokens as malformed", async () => {
    const { deps } = setup([{ rawText: '{"supplier_name": "Acme', stopReason: "max_tokens" }]);
    const { failure } = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(failure.error).toMatchObject({ code: "LLM_FAILED", reason: "malformed_output" });
    expect(failure.error.message).toContain("token limit");
  });

  it("treats another stop reason as malformed", async () => {
    const { deps } = setup([{ output: invoiceDraft(), stopReason: "other" }]);
    const { failure } = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(failure.error.reason).toBe("malformed_output");
  });

  it("treats text that is not JSON as malformed and keeps the raw text for debugging", async () => {
    const { deps } = setup([{ rawText: "I could not find an invoice." }]);
    const { failure, audit } = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(failure.error).toMatchObject({ reason: "malformed_output", message: "Model output unusable: not valid JSON." });
    expect(audit.llmOutput).toBe("I could not find an invoice.");
  });

  it("treats JSON that does not match the schema as malformed, without a repair attempt", async () => {
    const { provider, deps } = setup([
      { output: { ...invoiceDraft(), total: "230.00", extra: true } },
      { output: invoiceDraft() },
    ]);
    const { failure } = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(failure.error.reason).toBe("malformed_output");
    expect(failure.error.message).toContain("total");
    expect(provider.requests).toHaveLength(1);
  });

  it("returns provider unavailability as LLM_UNAVAILABLE", async () => {
    const { deps } = setup([new LlmUnavailableError("not_configured", "ANTHROPIC_API_KEY is not set.")]);
    const outcome = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT, external_id: "ext-1" }, deps));
    expect(outcome.failure).toMatchObject({
      status: "failed",
      error: { code: "LLM_UNAVAILABLE", reason: "not_configured", message: "ANTHROPIC_API_KEY is not set." },
      processing_metadata: { provider: "fake", prompt_version: "extraction.v1", attempts: 1 },
      external_id: "ext-1",
    });
    expect(outcome.failure.processing_metadata).not.toHaveProperty("model");
    expect(outcome.audit.llmOutput).toBeNull();
  });

  it("returns provider failures as LLM_FAILED with their reason", async () => {
    const { deps } = setup([new LlmFailedError("timeout", "Provider request timed out after retries.")]);
    const { failure } = expectFailed(await processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps));
    expect(failure.error).toEqual({
      code: "LLM_FAILED",
      reason: "timeout",
      message: "Provider request timed out after retries.",
    });
  });

  it("rethrows unexpected errors instead of hiding them", async () => {
    const { deps } = setup([new TypeError("bug")]);
    await expect(processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps)).rejects.toThrow(TypeError);
  });
});

describe("processInvoice: input validation", () => {
  it.each([
    ["empty text", { text: "" }],
    ["whitespace-only text", { text: " \n\t " }],
    ["a non-string text", { text: 42 }],
    ["a missing text", {}],
    ["an overlong source_name", { text: "x", source_name: "n".repeat(256) }],
  ])("rejects %s before calling the provider", async (_label, input) => {
    const { provider, deps } = setup([{ output: invoiceDraft() }]);
    const error = await processInvoice(input as never, deps).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InvalidInputError);
    expect(error).toMatchObject({ reason: "invalid" });
    expect(provider.requests).toHaveLength(0);
  });

  it("reports text over the limit as too large", async () => {
    const { provider, deps } = setup([]);
    const error = await processInvoice({ text: "x".repeat(MAX_INVOICE_TEXT_LENGTH + 1) }, deps).catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ name: "InvalidInputError", reason: "too_large" });
    expect(provider.requests).toHaveLength(0);
  });

  it("fails on an unknown prompt version before calling the provider", async () => {
    const { provider, deps } = setup([], { promptVersion: "extraction.v99" });
    await expect(processInvoice({ text: SYNTHETIC_INVOICE_TEXT }, deps)).rejects.toThrow(/Unknown prompt version/);
    expect(provider.requests).toHaveLength(0);
  });
});
