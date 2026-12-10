import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { LlmFailedError, LlmUnavailableError } from "../../src/core/errors.js";
import {
  AnthropicProvider,
  mapAnthropicError,
  toStructuredOutputSchema,
  type AnthropicMessagesClient,
} from "../../src/llm/anthropic.js";
import type { LlmExtractionRequest } from "../../src/llm/provider.js";
import { loadExtractionPrompt } from "../../src/prompts/index.js";

const request: LlmExtractionRequest = {
  systemPrompt: "STABLE SYSTEM PROMPT",
  schemaName: "invoice_draft",
  jsonSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: { year: { anyOf: [{ type: "integer", minimum: -1, maximum: 1 }, { type: "null" }] } },
    required: ["year"],
    additionalProperties: false,
  },
  userContent: "<invoice>\nACME\n</invoice>",
  cache: true,
  maxOutputTokens: 8000,
};

/** Builds an SDK response. The cast keeps tests focused on the fields the adapter reads. */
function sdkMessage(overrides: Record<string, unknown> = {}): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: '{"year":', citations: null },
      { type: "text", text: "2026}", citations: null },
    ],
    stop_reason: "end_turn",
    stop_sequence: null,
    stop_details: null,
    usage: {
      input_tokens: 40,
      output_tokens: 300,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 1500,
    },
    ...overrides,
  } as unknown as Anthropic.Message;
}

function providerWith(create: AnthropicMessagesClient["messages"]["create"]): AnthropicProvider {
  return new AnthropicProvider({
    apiKey: undefined,
    model: "claude-opus-5-5",
    effort: "medium",
    timeoutMs: 1000,
    client: { messages: { create } },
  });
}

describe("AnthropicProvider request", () => {
  it("sends the stable system prompt with a cache breakpoint, then the invoice", async () => {
    const create = vi.fn().mockResolvedValue(sdkMessage());
    await providerWith(create).extract(request);

    const [params, options] = create.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming, unknown];
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.max_tokens).toBe(8000);
    expect(params.system).toEqual([
      { type: "text", text: "STABLE SYSTEM PROMPT", cache_control: { type: "ephemeral" } },
    ]);
    expect(params.messages).toEqual([{ role: "user", content: "<invoice>\nACME\n</invoice>" }]);
    expect(params.output_config?.effort).toBe("medium");
    expect(params.output_config?.format).toEqual({
      type: "json_schema",
      schema: {
        type: "object",
        properties: { year: { anyOf: [{ type: "integer" }, { type: "null" }] } },
        required: ["year"],
        additionalProperties: false,
      },
    });
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("tool_choice");
    expect(options).toBeUndefined();
  });

  it("omits the cache breakpoint when caching is off", async () => {
    const create = vi.fn().mockResolvedValue(sdkMessage());
    await providerWith(create).extract({ ...request, cache: false });
    const [params] = create.mock.calls[0] as [Anthropic.MessageCreateParamsNonStreaming];
    expect(params.system).toEqual([{ type: "text", text: "STABLE SYSTEM PROMPT" }]);
  });

  it("passes the abort signal through", async () => {
    const create = vi.fn().mockResolvedValue(sdkMessage());
    const controller = new AbortController();
    await providerWith(create).extract({ ...request, signal: controller.signal });
    expect(create.mock.calls[0]?.[1]).toEqual({ signal: controller.signal });
  });

  it("sends byte-identical stable content for different invoices", async () => {
    const create = vi.fn().mockResolvedValue(sdkMessage());
    const provider = providerWith(create);
    await provider.extract({ ...request, userContent: "<invoice>\nA\n</invoice>" });
    await provider.extract({ ...request, userContent: "<invoice>\nB\n</invoice>" });
    const [first, second] = create.mock.calls.map(
      ([params]) => params as Anthropic.MessageCreateParamsNonStreaming,
    );
    expect(JSON.stringify(first?.system)).toBe(JSON.stringify(second?.system));
    expect(JSON.stringify(first?.output_config)).toBe(JSON.stringify(second?.output_config));
  });
});

describe("AnthropicProvider response mapping", () => {
  it("joins text blocks, parses JSON and maps usage", async () => {
    const result = await providerWith(vi.fn().mockResolvedValue(sdkMessage())).extract(request);
    expect(result).toMatchObject({
      output: { year: 2026 },
      rawText: '{"year":2026}',
      stopReason: "complete",
      provider: "anthropic",
      model: "claude-opus-5-5",
      usage: { inputTokens: 40, outputTokens: 300, cacheReadInputTokens: 0, cacheCreationInputTokens: 1500 },
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("returns undefined output for text that is not JSON", async () => {
    const message = sdkMessage({ content: [{ type: "text", text: "Sorry, I cannot", citations: null }] });
    const result = await providerWith(vi.fn().mockResolvedValue(message)).extract(request);
    expect(result.output).toBeUndefined();
    expect(result.rawText).toBe("Sorry, I cannot");
  });

  it.each([
    ["end_turn", "complete"],
    ["max_tokens", "max_tokens"],
    ["refusal", "refusal"],
    ["pause_turn", "other"],
    ["stop_sequence", "other"],
    [null, "other"],
  ])("maps stop_reason %s to %s", async (stopReason, expected) => {
    const result = await providerWith(vi.fn().mockResolvedValue(sdkMessage({ stop_reason: stopReason }))).extract(request);
    expect(result.stopReason).toBe(expected);
  });

  it("leaves usage fields undefined when the provider reports null", async () => {
    const message = sdkMessage({
      usage: { input_tokens: null, output_tokens: 7, cache_read_input_tokens: null, cache_creation_input_tokens: null },
    });
    const result = await providerWith(vi.fn().mockResolvedValue(message)).extract(request);
    expect(result.usage).toEqual({
      inputTokens: undefined,
      outputTokens: 7,
      cacheReadInputTokens: undefined,
      cacheCreationInputTokens: undefined,
    });
  });
});

describe("AnthropicProvider errors", () => {
  it("is unavailable without an API key", async () => {
    const provider = new AnthropicProvider({ apiKey: undefined, model: "m", effort: "medium", timeoutMs: 1000 });
    await expect(provider.extract(request)).rejects.toMatchObject({
      name: "LlmUnavailableError",
      reason: "not_configured",
    });
  });

  it("maps SDK errors thrown by the client", async () => {
    const error = new Anthropic.RateLimitError(429, { type: "error" }, "provider says slow down", new Headers());
    const provider = providerWith(vi.fn().mockRejectedValue(error));
    const thrown = await provider.extract(request).catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(LlmUnavailableError);
    expect(thrown).toMatchObject({ reason: "rate_limited", cause: error });
  });
});

describe("mapAnthropicError", () => {
  const headers = new Headers();
  const body = { type: "error" };
  const secretText = "provider response text that must not leak";

  it.each([
    ["authentication", new Anthropic.AuthenticationError(401, body, secretText, headers), LlmUnavailableError, "authentication"],
    ["permission", new Anthropic.PermissionDeniedError(403, body, secretText, headers), LlmUnavailableError, "authentication"],
    ["rate limit", new Anthropic.RateLimitError(429, body, secretText, headers), LlmUnavailableError, "rate_limited"],
    ["timeout", new Anthropic.APIConnectionTimeoutError({ message: secretText }), LlmFailedError, "timeout"],
    ["connection", new Anthropic.APIConnectionError({ message: secretText }), LlmFailedError, "connection"],
    ["abort", new Anthropic.APIUserAbortError({ message: secretText }), LlmFailedError, "aborted"],
    ["bad request", new Anthropic.BadRequestError(400, body, secretText, headers), LlmFailedError, "bad_request"],
    ["not found", new Anthropic.NotFoundError(404, body, secretText, headers), LlmFailedError, "bad_request"],
    ["server error", new Anthropic.InternalServerError(500, body, secretText, headers), LlmFailedError, "provider_error"],
    ["unknown", new TypeError(secretText), LlmFailedError, "provider_error"],
  ])("maps %s", (_label, error, errorClass, reason) => {
    const mapped = mapAnthropicError(error);
    expect(mapped).toBeInstanceOf(errorClass);
    expect(mapped).toMatchObject({ reason, cause: error });
    expect(mapped.message).not.toContain(secretText);
  });

  it("keeps the HTTP status on failed calls", () => {
    const mapped = mapAnthropicError(new Anthropic.InternalServerError(503, { type: "error" }, "x", new Headers()));
    expect(mapped).toMatchObject({ status: 503 });
  });
});

describe("toStructuredOutputSchema", () => {
  it("keeps property names that look like keywords", () => {
    const schema = toStructuredOutputSchema({
      type: "object",
      properties: { minimum: { type: "integer", minimum: 0 } },
      required: ["minimum"],
      additionalProperties: false,
    });
    expect(schema).toEqual({
      type: "object",
      properties: { minimum: { type: "integer" } },
      required: ["minimum"],
      additionalProperties: false,
    });
  });

  it("leaves no unsupported keyword and closes every object in the real draft schema", () => {
    const schema = toStructuredOutputSchema(loadExtractionPrompt().jsonSchema);
    const text = JSON.stringify(schema);
    for (const keyword of ["$schema", '"minimum"', '"maximum"', "minLength", "maxLength"]) {
      expect(text).not.toContain(keyword);
    }

    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (node === null || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      if (record["type"] === "object") expect(record["additionalProperties"]).toBe(false);
      Object.values(record).forEach(visit);
    };
    visit(schema);
  });
});
