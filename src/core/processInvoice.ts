import { createHash } from "node:crypto";
import { Decimal } from "decimal.js";
import type { LlmProvider, LlmResult } from "../llm/provider.js";
import { buildInvoiceUserContent, loadExtractionPrompt } from "../prompts/index.js";
import {
  InvalidInputError,
  LlmFailedError,
  LlmUnavailableError,
  type LlmFailureReason,
  type LlmUnavailableReason,
} from "./errors.js";
import { normalizeDraft } from "./normalize/draft.js";
import { formatMoney } from "./normalize/money.js";
import { estimateCost, type TokenUsage } from "./pricing.js";
import {
  InvoiceDraftSchema,
  MAX_INVOICE_TEXT_LENGTH,
  ProcessInvoiceInputSchema,
  type InvoiceExtractionResult,
  type ProcessingMetadata,
  type ProcessInvoiceInput,
} from "./schema.js";
import type { NormalizedInvoice } from "./types.js";
import { formatRejectionReason, validateInvoice } from "./validate.js";

export interface ProcessInvoiceDeps {
  readonly provider: LlmProvider;
  readonly settings: {
    /** Unset means the latest released prompt. */
    readonly promptVersion?: string | undefined;
    readonly cache: boolean;
    readonly maxOutputTokens: number;
    /** Decimal string, e.g. "0.00" (SPEC §8.2). */
    readonly amountTolerance: string;
  };
  /** Milliseconds; injectable for tests. */
  readonly now?: () => number;
}

export interface ProcessInvoiceOptions {
  readonly signal?: AbortSignal;
}

/** Data kept for storage and debugging, not part of the public result (SPEC §9.1). */
export interface ProcessingAudit {
  readonly sourceText: string;
  readonly sourceSha256: string;
  /** Parsed model output, or raw text when it was not JSON; null when no reply arrived. */
  readonly llmOutput: unknown;
}

export type ExtractionFailureReason = LlmUnavailableReason | LlmFailureReason | "refused" | "malformed_output";

export interface ExtractionFailure {
  readonly status: "failed";
  readonly error: {
    readonly code: "LLM_FAILED" | "LLM_UNAVAILABLE";
    readonly reason: ExtractionFailureReason;
    readonly message: string;
  };
  readonly processing_metadata: ProcessingMetadata;
  readonly source_name: string | null;
  readonly external_id: string | null;
}

export type ProcessInvoiceOutcome =
  | { readonly kind: "processed"; readonly result: InvoiceExtractionResult; readonly audit: ProcessingAudit }
  | { readonly kind: "failed"; readonly failure: ExtractionFailure; readonly audit: ProcessingAudit };

const MAX_REPORTED_SCHEMA_ISSUES = 5;

/**
 * Extracts, normalizes and validates one invoice (SPEC §3). One LLM call, no repair or
 * retries beyond the SDK's own. Transport-agnostic: no HTTP, no database.
 *
 * Throws `InvalidInputError` for unusable input and an `Error` for an unknown prompt version.
 * Every LLM problem (unavailable, failed, refused, malformed) is returned as a `failed`
 * outcome, so the caller can store it and map it to a response.
 */
export async function processInvoice(
  input: ProcessInvoiceInput,
  deps: ProcessInvoiceDeps,
  options: ProcessInvoiceOptions = {},
): Promise<ProcessInvoiceOutcome> {
  const now = deps.now ?? (() => performance.now());
  const started = now();

  const parsedInput = parseInput(input);
  const sourceText = parsedInput.text;
  const sourceName = parsedInput.source_name ?? null;
  const externalId = parsedInput.external_id ?? null;
  const prompt = loadExtractionPrompt(deps.settings.promptVersion);

  const audit = (llmOutput: unknown): ProcessingAudit => ({
    sourceText,
    sourceSha256: createHash("sha256").update(sourceText).digest("hex"),
    llmOutput,
  });
  const fail = (
    code: ExtractionFailure["error"]["code"],
    reason: ExtractionFailureReason,
    message: string,
    llm: LlmResult | null,
  ): ProcessInvoiceOutcome => ({
    kind: "failed",
    failure: {
      status: "failed",
      error: { code, reason, message },
      processing_metadata: buildMetadata(deps.provider.name, prompt.version, llm, durationSince(started, now)),
      source_name: sourceName,
      external_id: externalId,
    },
    audit: audit(llm === null ? null : (llm.output ?? llm.rawText)),
  });

  let llm: LlmResult;
  try {
    llm = await deps.provider.extract({
      systemPrompt: prompt.systemPrompt,
      schemaName: prompt.schemaName,
      jsonSchema: prompt.jsonSchema,
      userContent: buildInvoiceUserContent(sourceText),
      cache: deps.settings.cache,
      maxOutputTokens: deps.settings.maxOutputTokens,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    if (error instanceof LlmUnavailableError) return fail("LLM_UNAVAILABLE", error.reason, error.message, null);
    if (error instanceof LlmFailedError) return fail("LLM_FAILED", error.reason, error.message, null);
    throw error;
  }

  if (llm.stopReason === "refusal") {
    return fail("LLM_FAILED", "refused", "The model declined to process this invoice.", llm);
  }
  if (llm.stopReason !== "complete") {
    const detail = llm.stopReason === "max_tokens" ? "output was cut off at the token limit" : "the reply ended unexpectedly";
    return fail("LLM_FAILED", "malformed_output", `Model output unusable: ${detail}.`, llm);
  }
  if (llm.output === undefined) {
    return fail("LLM_FAILED", "malformed_output", "Model output unusable: not valid JSON.", llm);
  }

  const draftResult = InvoiceDraftSchema.safeParse(llm.output);
  if (!draftResult.success) {
    const issues = draftResult.error.issues
      .slice(0, MAX_REPORTED_SCHEMA_ISSUES)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
    return fail("LLM_FAILED", "malformed_output", `Model output does not match the schema: ${issues.join("; ")}.`, llm);
  }

  const normalized = normalizeDraft(draftResult.data, sourceText);
  const validation = validateInvoice(normalized.invoice, {
    amountTolerance: new Decimal(deps.settings.amountTolerance),
  });

  const result: InvoiceExtractionResult = {
    status: validation.status,
    rejection_reason: formatRejectionReason(validation.reasons),
    rejection_reasons: [...validation.reasons],
    ...serializeInvoice(normalized.invoice),
    warnings: [...normalized.warnings],
    processing_metadata: buildMetadata(deps.provider.name, prompt.version, llm, durationSince(started, now)),
    source_name: sourceName,
    external_id: externalId,
  };
  return { kind: "processed", result, audit: audit(llm.output) };
}

/** Normalizes line endings and a BOM (SPEC §4.2), then validates the shape. */
function parseInput(input: ProcessInvoiceInput): { text: string; source_name?: string; external_id?: string } {
  const candidate =
    typeof input === "object" && input !== null && typeof input.text === "string"
      ? { ...input, text: input.text.replace(/^﻿/, "").replace(/\r\n?/g, "\n") }
      : input;
  const parsed = ProcessInvoiceInputSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;

  const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
  const tooLarge =
    typeof candidate?.text === "string" && candidate.text.length > MAX_INVOICE_TEXT_LENGTH;
  throw new InvalidInputError(tooLarge ? "too_large" : "invalid", issues);
}

function durationSince(started: number, now: () => number): number {
  return Math.max(0, Math.round(now() - started));
}

const roundedMoney = (value: Decimal | null): number | null => (value === null ? null : Number(formatMoney(value)));

/** Converts the normalized invoice to the public field shape (SPEC §5.1). */
type SerializedInvoiceFields = Pick<
  InvoiceExtractionResult,
  "supplier_name" | "invoice_number" | "invoice_date" | "invoice_date_raw" | "currency" | "total" | "tax_amount" | "line_items"
>;

function serializeInvoice(invoice: NormalizedInvoice): SerializedInvoiceFields {
  return {
    supplier_name: invoice.supplierName,
    invoice_number: invoice.invoiceNumber,
    invoice_date: invoice.invoiceDate.iso,
    invoice_date_raw: invoice.invoiceDate.raw,
    currency: invoice.currency,
    total: roundedMoney(invoice.total),
    tax_amount: roundedMoney(invoice.taxAmount),
    line_items: invoice.lineItems.map((line) => ({
      description: line.description,
      quantity: line.quantity === null ? null : line.quantity.toNumber(),
      unit_price: roundedMoney(line.unitPrice),
      amount: roundedMoney(line.amount),
    })),
  };
}

/** Builds metadata, leaving out whatever the provider did not report (SPEC §7.2). */
function buildMetadata(
  providerName: string,
  promptVersion: string,
  llm: LlmResult | null,
  durationMs: number,
): ProcessingMetadata {
  const metadata: ProcessingMetadata = {
    provider: llm?.provider ?? providerName,
    prompt_version: promptVersion,
    attempts: 1,
    duration_ms: durationMs,
  };
  if (llm === null) return metadata;

  metadata.model = llm.model;
  metadata.llm_duration_ms = llm.latencyMs;
  metadata.token_usage = toTokenUsageMetadata(llm.usage);
  const cost = estimateCost(llm.model, llm.usage);
  if (cost !== null) {
    metadata.estimated_cost_usd = cost.costUsd.toDecimalPlaces(6).toNumber();
    metadata.cost_without_cache_usd = cost.costWithoutCacheUsd.toDecimalPlaces(6).toNumber();
  }
  return metadata;
}

function toTokenUsageMetadata(usage: TokenUsage): NonNullable<ProcessingMetadata["token_usage"]> {
  const tokenUsage: NonNullable<ProcessingMetadata["token_usage"]> = {};
  if (usage.inputTokens !== undefined) tokenUsage.input_tokens = usage.inputTokens;
  if (usage.outputTokens !== undefined) tokenUsage.output_tokens = usage.outputTokens;
  if (usage.cacheReadInputTokens !== undefined) tokenUsage.cache_read_input_tokens = usage.cacheReadInputTokens;
  if (usage.cacheCreationInputTokens !== undefined) {
    tokenUsage.cache_creation_input_tokens = usage.cacheCreationInputTokens;
  }
  return tokenUsage;
}
