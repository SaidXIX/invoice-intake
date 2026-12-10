import { Decimal } from "decimal.js";
import { z } from "zod";
import type { ExtractionFailure } from "../core/processInvoice.js";
import type { InvoiceExtractionResult, RejectionCode } from "../core/schema.js";

/** One entry of `samples/expected.json`. */
export const ExpectedInvoiceSchema = z.object({
  file: z.string().min(1),
  status: z.enum(["accepted", "rejected"]),
  rejection_reason: z.string().nullable(),
  supplier_name: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable(),
  currency: z.string().nullable(),
  total: z.number().nullable(),
  tax_amount: z.number().nullable(),
  line_items: z.array(
    z.object({
      description: z.string(),
      quantity: z.number().nullable(),
      unit_price: z.number().nullable(),
      amount: z.number().nullable(),
    }),
  ),
});
export const ExpectedFileSchema = z.array(ExpectedInvoiceSchema);
export type ExpectedInvoice = z.infer<typeof ExpectedInvoiceSchema>;

/** Scored fields, in report order (SPEC §10.3). */
export const SCORED_FIELDS = [
  "supplier_name",
  "invoice_number",
  "invoice_date",
  "currency",
  "total",
  "tax_amount",
  "line_items",
  "status",
] as const;
export type ScoredField = (typeof SCORED_FIELDS)[number];

export interface FieldScore {
  readonly correct: boolean;
  readonly expected: unknown;
  readonly actual: unknown;
}

export interface InvoiceScore {
  readonly file: string;
  readonly fields: Readonly<Record<ScoredField, FieldScore>>;
  /** Null for accepted invoices or when the expected text maps to no known code. */
  readonly expectedRejectionCode: RejectionCode | null;
  /** True when that code is among the actual rejection reasons; null when not applicable. */
  readonly rejectionCauseMatches: boolean | null;
}

const collapse = (value: string): string => value.trim().replace(/\s+/g, " ");

function bothNullOr<T>(expected: T | null, actual: T | null, equal: (a: T, b: T) => boolean): boolean {
  if (expected === null || actual === null) return expected === actual;
  return equal(expected, actual);
}

const moneyEqual = (a: number | null, b: number | null): boolean =>
  bothNullOr(a, b, (x, y) => new Decimal(x).toFixed(2, Decimal.ROUND_HALF_UP) === new Decimal(y).toFixed(2, Decimal.ROUND_HALF_UP));

const numberEqual = (a: number | null, b: number | null): boolean => bothNullOr(a, b, (x, y) => new Decimal(x).eq(y));

const lineItemsEqual = (expected: ExpectedInvoice["line_items"], actual: InvoiceExtractionResult["line_items"]): boolean =>
  expected.length === actual.length &&
  expected.every((line, index) => {
    const other = actual[index];
    return (
      other !== undefined &&
      collapse(line.description) === collapse(other.description) &&
      numberEqual(line.quantity, other.quantity) &&
      moneyEqual(line.unit_price, other.unit_price) &&
      moneyEqual(line.amount, other.amount)
    );
  });

/** Maps the README's free-text reasons to codes (SPEC §10.3); the wording is not scored. */
const REASON_PATTERNS: ReadonlyArray<readonly [RegExp, RejectionCode]> = [
  [/add up|do not equal|mismatch/i, "TOTAL_MISMATCH"],
  [/not a valid date|invalid.*date/i, "INVALID_INVOICE_DATE"],
  [/missing.*supplier/i, "MISSING_SUPPLIER_NAME"],
  [/missing.*invoice number/i, "MISSING_INVOICE_NUMBER"],
  [/missing.*date/i, "MISSING_INVOICE_DATE"],
  [/missing.*currency/i, "MISSING_CURRENCY"],
  [/missing.*total/i, "MISSING_TOTAL"],
];

export function rejectionCodeForText(text: string): RejectionCode | null {
  return REASON_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** Scores one invoice. A failed extraction is wrong on every field (SPEC §10.2). */
export function scoreInvoice(expected: ExpectedInvoice, actual: InvoiceExtractionResult | ExtractionFailure): InvoiceScore {
  const expectedRejectionCode =
    expected.status === "rejected" && expected.rejection_reason !== null
      ? rejectionCodeForText(expected.rejection_reason)
      : null;

  if (actual.status === "failed") {
    const failed = (field: ScoredField): FieldScore => ({
      correct: false,
      expected: expected[field],
      actual: `failed: ${actual.error.code}`,
    });
    return {
      file: expected.file,
      fields: Object.fromEntries(SCORED_FIELDS.map((field) => [field, failed(field)])) as Record<ScoredField, FieldScore>,
      expectedRejectionCode,
      rejectionCauseMatches: expectedRejectionCode === null ? null : false,
    };
  }

  const score = <K extends ScoredField>(field: K, correct: boolean): FieldScore => ({
    correct,
    expected: expected[field],
    actual: actual[field],
  });

  return {
    file: expected.file,
    fields: {
      supplier_name: score(
        "supplier_name",
        bothNullOr(expected.supplier_name, actual.supplier_name, (a, b) => collapse(a) === collapse(b)),
      ),
      invoice_number: score(
        "invoice_number",
        bothNullOr(expected.invoice_number, actual.invoice_number, (a, b) => a.trim() === b.trim()),
      ),
      invoice_date: score("invoice_date", expected.invoice_date === actual.invoice_date),
      currency: score("currency", expected.currency === actual.currency),
      total: score("total", moneyEqual(expected.total, actual.total)),
      tax_amount: score("tax_amount", moneyEqual(expected.tax_amount, actual.tax_amount)),
      line_items: score("line_items", lineItemsEqual(expected.line_items, actual.line_items)),
      status: score("status", expected.status === actual.status),
    },
    expectedRejectionCode,
    rejectionCauseMatches:
      expectedRejectionCode === null
        ? null
        : actual.rejection_reasons.some((reason) => reason.code === expectedRejectionCode),
  };
}
