import Anthropic from "@anthropic-ai/sdk";
import { LlmFailedError, LlmUnavailableError } from "../core/errors.js";
import type { TokenUsage } from "../core/pricing.js";
import {
  parseJsonOutput,
  type LlmExtractionRequest,
  type LlmProvider,
  type LlmResult,
  type LlmStopReason,
} from "./provider.js";

export type AnthropicEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** The slice of the SDK client this adapter uses; lets tests pass a mock. */
export interface AnthropicMessagesClient {
  readonly messages: {
    create(
      body: Anthropic.MessageCreateParamsNonStreaming,
      options?: { signal?: AbortSignal },
    ): Promise<Anthropic.Message>;
  };
}

export interface AnthropicProviderOptions {
  readonly apiKey: string | undefined;
  readonly model: string;
  readonly effort: AnthropicEffort;
  readonly timeoutMs: number;
  /** Pre-built client, for tests. When set, `apiKey` and `timeoutMs` are not used. */
  readonly client?: AnthropicMessagesClient;
}

/** SDK retries on 408/409/429/5xx and connection errors before an error reaches us (SPEC §11.2). */
const SDK_MAX_RETRIES = 2;

/**
 * Anthropic adapter (SPEC §6.3, §11.1, §13.1): structured JSON output, a cache breakpoint
 * after the stable system prompt, and usage/stop-reason/error mapping. No retries or
 * repair logic of its own.
 */
export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic";
  private readonly client: AnthropicMessagesClient | null;
  private readonly model: string;
  private readonly effort: AnthropicEffort;

  constructor(options: AnthropicProviderOptions) {
    this.model = options.model;
    this.effort = options.effort;
    this.client =
      options.client ??
      (options.apiKey === undefined
        ? null
        : new Anthropic({ apiKey: options.apiKey, timeout: options.timeoutMs, maxRetries: SDK_MAX_RETRIES }));
  }

  async extract(request: LlmExtractionRequest): Promise<LlmResult> {
    if (this.client === null) {
      throw new LlmUnavailableError("not_configured", "ANTHROPIC_API_KEY is not set.");
    }

    const started = performance.now();
    let message: Anthropic.Message;
    try {
      const options = request.signal === undefined ? undefined : { signal: request.signal };
      message = await this.client.messages.create(this.buildParams(request), options);
    } catch (error) {
      throw mapAnthropicError(error);
    }
    const latencyMs = Math.round(performance.now() - started);

    const rawText = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");

    return {
      output: parseJsonOutput(rawText),
      rawText,
      stopReason: mapStopReason(message.stop_reason),
      provider: this.name,
      model: message.model,
      usage: mapUsage(message.usage),
      latencyMs,
    };
  }

  private buildParams(request: LlmExtractionRequest): Anthropic.MessageCreateParamsNonStreaming {
    const systemBlock: Anthropic.TextBlockParam = { type: "text", text: request.systemPrompt };
    if (request.cache) systemBlock.cache_control = { type: "ephemeral" };

    return {
      model: this.model,
      max_tokens: request.maxOutputTokens,
      system: [systemBlock],
      messages: [{ role: "user", content: request.userContent }],
      output_config: {
        effort: this.effort,
        format: { type: "json_schema", schema: toStructuredOutputSchema(request.jsonSchema) },
      },
    };
  }
}

/** JSON Schema keywords the structured-output API does not accept. */
const UNSUPPORTED_SCHEMA_KEYWORDS: ReadonlySet<string> = new Set([
  "$schema",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
]);

/**
 * Removes unsupported keywords (Zod adds `minimum`/`maximum` to integers, for example).
 * Property names under `properties` are kept even if they match a keyword.
 * The Zod schema still enforces the full rules when the output is validated.
 */
export function toStructuredOutputSchema(schema: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return stripKeywords(schema) as Record<string, unknown>;
}

function stripKeywords(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripKeywords);
  if (node === null || typeof node !== "object") return node;

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) continue;
    if (key === "properties" && value !== null && typeof value === "object") {
      result[key] = Object.fromEntries(
        Object.entries(value).map(([name, propertySchema]) => [name, stripKeywords(propertySchema)]),
      );
    } else {
      result[key] = stripKeywords(value);
    }
  }
  return result;
}

function mapStopReason(reason: Anthropic.StopReason | null): LlmStopReason {
  switch (reason) {
    case "end_turn":
      return "complete";
    case "max_tokens":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return "other";
  }
}

function mapUsage(usage: Anthropic.Usage): TokenUsage {
  const optional = (count: number | null | undefined): number | undefined => count ?? undefined;
  return {
    inputTokens: optional(usage.input_tokens),
    outputTokens: optional(usage.output_tokens),
    cacheReadInputTokens: optional(usage.cache_read_input_tokens),
    cacheCreationInputTokens: optional(usage.cache_creation_input_tokens),
  };
}

/**
 * Maps SDK errors to core errors. Messages use only the status and error class, never the
 * provider's response text, so nothing from the request can leak; the original is kept as `cause`.
 */
export function mapAnthropicError(error: unknown): Error {
  const cause = { cause: error };
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new LlmUnavailableError("authentication", `Provider rejected the credentials (HTTP ${error.status}).`, cause);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new LlmUnavailableError("rate_limited", "Provider rate limit reached after retries (HTTP 429).", cause);
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new LlmFailedError("timeout", "Provider request timed out after retries.", cause);
  }
  if (error instanceof Anthropic.APIUserAbortError) {
    return new LlmFailedError("aborted", "Provider request was aborted.", cause);
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new LlmFailedError("connection", "Could not connect to the provider after retries.", cause);
  }
  if (error instanceof Anthropic.APIError) {
    const status = typeof error.status === "number" ? error.status : undefined;
    const reason = status !== undefined && status >= 400 && status < 500 ? "bad_request" : "provider_error";
    return new LlmFailedError(reason, `Provider returned an error (HTTP ${status ?? "unknown"}).`, { ...cause, status });
  }
  return new LlmFailedError("provider_error", "Unexpected error while calling the provider.", cause);
}
