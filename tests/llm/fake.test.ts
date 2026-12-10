import { describe, expect, it } from "vitest";
import { FakeLlmProvider } from "../../src/llm/fake.js";
import type { LlmExtractionRequest } from "../../src/llm/provider.js";

const request: LlmExtractionRequest = {
  systemPrompt: "system",
  schemaName: "invoice_draft",
  jsonSchema: { type: "object" },
  userContent: "<invoice>\ntext\n</invoice>",
  cache: true,
  maxOutputTokens: 1000,
};

describe("FakeLlmProvider", () => {
  it("replays scripted steps in order and records requests", async () => {
    const provider = new FakeLlmProvider([
      { output: { a: 1 }, usage: { inputTokens: 10, outputTokens: 2 } },
      { rawText: "not json", stopReason: "max_tokens" },
    ]);

    const first = await provider.extract(request);
    expect(first).toEqual({
      output: { a: 1 },
      rawText: '{"a":1}',
      stopReason: "complete",
      provider: "fake",
      model: "fake-model",
      usage: { inputTokens: 10, outputTokens: 2 },
      latencyMs: 0,
    });

    const second = await provider.extract(request);
    expect(second.output).toBeUndefined();
    expect(second.rawText).toBe("not json");
    expect(second.stopReason).toBe("max_tokens");
    expect(provider.requests).toEqual([request, request]);
  });

  it("throws a scripted error", async () => {
    const provider = new FakeLlmProvider([new Error("boom")]);
    await expect(provider.extract(request)).rejects.toThrow("boom");
  });

  it("throws when no step is left", async () => {
    await expect(new FakeLlmProvider([]).extract(request)).rejects.toThrow(/no scripted step/);
  });
});
