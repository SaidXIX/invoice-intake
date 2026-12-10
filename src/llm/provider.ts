import type { TokenUsage } from "../core/pricing.js";

/** The only way core talks to an LLM (SPEC §11.1). Adapters map transport failures to core errors. */
export interface LlmProvider {
  readonly name: string;
  extract(request: LlmExtractionRequest): Promise<LlmResult>;
}

export interface LlmExtractionRequest {
  /** Stable instructions; identical bytes across requests so the prefix can be cached. */
  readonly systemPrompt: string;
  readonly schemaName: string;
  /** JSON Schema for the output, generated from the Zod draft schema. */
  readonly jsonSchema: Readonly<Record<string, unknown>>;
  /** The invoice text, already wrapped in delimiters. Sent after the stable content. */
  readonly userContent: string;
  readonly cache: boolean;
  readonly maxOutputTokens: number;
  readonly signal?: AbortSignal;
}

/** Normalized across providers; callers decide what each stop reason means. */
export type LlmStopReason = "complete" | "max_tokens" | "refusal" | "other";

export interface LlmResult {
  /** Parsed JSON, or `undefined` when the text is not valid JSON. Not yet schema-validated. */
  readonly output: unknown;
  readonly rawText: string;
  readonly stopReason: LlmStopReason;
  readonly provider: string;
  /** The model the provider reports having used. */
  readonly model: string;
  readonly usage: TokenUsage;
  readonly latencyMs: number;
}

/** Parses model text as JSON; `undefined` when it is not valid JSON. */
export function parseJsonOutput(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
