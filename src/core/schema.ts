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
