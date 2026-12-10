import { z } from "zod";

/**
 * The LLM draft (SPEC §5.2): what the model read, kept apart from how it was interpreted,
 * so deterministic code can check the interpretation. Every value is nullable: missing stays missing.
 */

/** An amount as written (`raw`) plus the model's canonical decimal string (`value`). */
export const AmountDraftSchema = z.strictObject({
  raw: z.string().nullable(),
  value: z.string().nullable(),
});

export const DATE_ORDERS = ["ISO", "DMY", "MDY", "YMD", "TEXTUAL"] as const;

export const InvoiceDateDraftSchema = z.strictObject({
  raw: z.string().nullable(),
  year: z.number().int().nullable(),
  month: z.number().int().nullable(),
  day: z.number().int().nullable(),
  order_assumed: z.enum(DATE_ORDERS).nullable(),
  ambiguous: z.boolean(),
});

export const CurrencyDraftSchema = z.strictObject({
  raw: z.string().nullable(),
  iso: z.string().nullable(),
});

export const LineItemDraftSchema = z.strictObject({
  description: z.string(),
  quantity: AmountDraftSchema,
  unit_price: AmountDraftSchema,
  amount: AmountDraftSchema,
});

export const InvoiceDraftSchema = z.strictObject({
  supplier_name: z.string().nullable(),
  customer_name: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: InvoiceDateDraftSchema,
  currency: CurrencyDraftSchema,
  total: AmountDraftSchema,
  tax_amount: AmountDraftSchema,
  subtotal: AmountDraftSchema,
  tax_rate_percent: z.string().nullable(),
  line_items: z.array(LineItemDraftSchema),
  notes: z.array(z.string()),
});

export type AmountDraft = z.infer<typeof AmountDraftSchema>;
export type InvoiceDateDraft = z.infer<typeof InvoiceDateDraftSchema>;
export type CurrencyDraft = z.infer<typeof CurrencyDraftSchema>;
export type LineItemDraft = z.infer<typeof LineItemDraftSchema>;
export type InvoiceDraft = z.infer<typeof InvoiceDraftSchema>;

/** Warnings never cause rejection (SPEC §6.4, §6.6, §6.7). */
export const WARNING_CODES = [
  "value_mismatch",
  "unparseable_value",
  "ungrounded_value",
  "supplier_equals_customer",
  "line_arithmetic_mismatch",
  "subtotal_mismatch",
  "tax_rate_mismatch",
  "tax_not_stated",
  "no_line_items",
  "date_order_ambiguous",
  "date_without_source_text",
  "currency_assumed_usd",
  "currency_unrecognized",
  "extraction_note",
] as const;

export const WarningSchema = z.object({
  code: z.enum(WARNING_CODES),
  message: z.string(),
  field: z.string().optional(),
});

export type WarningCode = (typeof WARNING_CODES)[number];
export type Warning = z.infer<typeof WarningSchema>;

/** Rejection codes in the order reasons are reported (SPEC §7.2, §7.3). */
export const REJECTION_CODES = [
  "MISSING_SUPPLIER_NAME",
  "MISSING_INVOICE_NUMBER",
  "MISSING_INVOICE_DATE",
  "MISSING_CURRENCY",
  "MISSING_TOTAL",
  "INVALID_INVOICE_DATE",
  "TOTAL_MISMATCH",
] as const;

export const RejectionReasonSchema = z.object({
  code: z.enum(REJECTION_CODES),
  message: z.string(),
});

export type RejectionCode = (typeof REJECTION_CODES)[number];
export type RejectionReason = z.infer<typeof RejectionReasonSchema>;

export type InvoiceStatus = "accepted" | "rejected";

/** Caller input (SPEC §4.1). Text is normalized (BOM, line endings) before this check. */
export const MAX_INVOICE_TEXT_LENGTH = 100_000;

export const ProcessInvoiceInputSchema = z.object({
  text: z
    .string()
    .max(MAX_INVOICE_TEXT_LENGTH, `text must be at most ${MAX_INVOICE_TEXT_LENGTH} characters`)
    .refine((text) => text.trim().length > 0, "text must not be empty"),
  source_name: z.string().max(255).optional(),
  external_id: z.string().max(255).optional(),
});

export type ProcessInvoiceInput = z.input<typeof ProcessInvoiceInputSchema>;

/** Every property is optional: omitted, never faked, when unavailable (SPEC §7.2). */
export const ProcessingMetadataSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  prompt_version: z.string().optional(),
  attempts: z.number().int().optional(),
  duration_ms: z.number().int().optional(),
  llm_duration_ms: z.number().int().optional(),
  token_usage: z
    .object({
      input_tokens: z.number().int().optional(),
      output_tokens: z.number().int().optional(),
      cache_read_input_tokens: z.number().int().optional(),
      cache_creation_input_tokens: z.number().int().optional(),
    })
    .optional(),
  estimated_cost_usd: z.number().optional(),
  cost_without_cache_usd: z.number().optional(),
});

export type ProcessingMetadata = z.infer<typeof ProcessingMetadataSchema>;

export const LineItemResultSchema = z.object({
  description: z.string(),
  quantity: z.number().nullable(),
  unit_price: z.number().nullable(),
  amount: z.number().nullable(),
});

/** The public extraction result (SPEC §5.1, §7.2), before storage adds `id` and `created_at`. */
export const InvoiceExtractionResultSchema = z.object({
  status: z.enum(["accepted", "rejected"]),
  rejection_reason: z.string().nullable(),
  rejection_reasons: z.array(RejectionReasonSchema),
  supplier_name: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable(),
  invoice_date_raw: z.string().nullable(),
  currency: z.string().nullable(),
  total: z.number().nullable(),
  tax_amount: z.number().nullable(),
  line_items: z.array(LineItemResultSchema),
  warnings: z.array(WarningSchema),
  processing_metadata: ProcessingMetadataSchema,
  source_name: z.string().nullable(),
  external_id: z.string().nullable(),
});

export type LineItemResult = z.infer<typeof LineItemResultSchema>;
export type InvoiceExtractionResult = z.infer<typeof InvoiceExtractionResultSchema>;
