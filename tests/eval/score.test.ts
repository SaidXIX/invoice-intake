import { describe, expect, it } from "vitest";
import type { ExtractionFailure } from "../../src/core/processInvoice.js";
import type { InvoiceExtractionResult } from "../../src/core/schema.js";
import { rejectionCodeForText, scoreInvoice, SCORED_FIELDS, type ExpectedInvoice } from "../../src/eval/score.js";

function expectedInvoice(overrides: Partial<ExpectedInvoice> = {}): ExpectedInvoice {
  return {
    file: "x.txt",
    status: "accepted",
    rejection_reason: null,
    supplier_name: "Acme Supplies Ltd",
    invoice_number: "A-100",
    invoice_date: "2026-05-04",
    currency: "EUR",
    total: 230.1,
    tax_amount: 30,
    line_items: [{ description: "Widget, blue", quantity: 2, unit_price: 100.05, amount: 200.1 }],
    ...overrides,
  };
}

function actualResult(overrides: Partial<InvoiceExtractionResult> = {}): InvoiceExtractionResult {
  return {
    status: "accepted",
    rejection_reason: null,
    rejection_reasons: [],
    supplier_name: "Acme Supplies Ltd",
    invoice_number: "A-100",
    invoice_date: "2026-05-04",
    invoice_date_raw: "2026-05-04",
    currency: "EUR",
    total: 230.1,
    tax_amount: 30,
    line_items: [{ description: "Widget, blue", quantity: 2, unit_price: 100.05, amount: 200.1 }],
    warnings: [],
    processing_metadata: {},
    source_name: "x.txt",
    external_id: null,
    ...overrides,
  };
}

const correctFields = (score: ReturnType<typeof scoreInvoice>) =>
  SCORED_FIELDS.filter((field) => score.fields[field].correct);

describe("scoreInvoice", () => {
  it("marks every field correct on an exact match", () => {
    expect(correctFields(scoreInvoice(expectedInvoice(), actualResult()))).toEqual([...SCORED_FIELDS]);
  });

  it("collapses whitespace in the supplier name but keeps case", () => {
    expect(scoreInvoice(expectedInvoice(), actualResult({ supplier_name: "  Acme  Supplies\nLtd " })).fields.supplier_name.correct).toBe(true);
    expect(scoreInvoice(expectedInvoice(), actualResult({ supplier_name: "ACME Supplies Ltd" })).fields.supplier_name.correct).toBe(false);
  });

  it("trims the invoice number, case-sensitive", () => {
    expect(scoreInvoice(expectedInvoice(), actualResult({ invoice_number: " A-100 " })).fields.invoice_number.correct).toBe(true);
    expect(scoreInvoice(expectedInvoice(), actualResult({ invoice_number: "a-100" })).fields.invoice_number.correct).toBe(false);
  });

  it("counts both null as equal and one null as wrong", () => {
    const score = scoreInvoice(
      expectedInvoice({ invoice_number: null, invoice_date: null, tax_amount: null }),
      actualResult({ invoice_number: null, invoice_date: null, tax_amount: 0 }),
    );
    expect(score.fields.invoice_number.correct).toBe(true);
    expect(score.fields.invoice_date.correct).toBe(true);
    expect(score.fields.tax_amount.correct).toBe(false);
  });

  it("compares money at 2 places", () => {
    expect(scoreInvoice(expectedInvoice(), actualResult({ total: 230.1 })).fields.total.correct).toBe(true);
    expect(scoreInvoice(expectedInvoice(), actualResult({ total: 230.11 })).fields.total.correct).toBe(false);
  });

  it("needs every line item to match, in order", () => {
    const two = [
      { description: "A", quantity: 1, unit_price: 1, amount: 1 },
      { description: "B", quantity: 1, unit_price: 2, amount: 2 },
    ];
    const reversed = [two[1]!, two[0]!];
    expect(scoreInvoice(expectedInvoice({ line_items: two }), actualResult({ line_items: two })).fields.line_items.correct).toBe(true);
    expect(scoreInvoice(expectedInvoice({ line_items: two }), actualResult({ line_items: reversed })).fields.line_items.correct).toBe(false);
    expect(scoreInvoice(expectedInvoice({ line_items: two }), actualResult({ line_items: [two[0]!] })).fields.line_items.correct).toBe(false);
    expect(
      scoreInvoice(expectedInvoice(), actualResult({ line_items: [{ description: "Widget, blue", quantity: 3, unit_price: 100.05, amount: 200.1 }] }))
        .fields.line_items.correct,
    ).toBe(false);
  });

  it("checks the rejection cause by code, not wording", () => {
    const expected = expectedInvoice({ status: "rejected", rejection_reason: "Line items plus tax do not add up to the stated total." });
    const matching = actualResult({
      status: "rejected",
      rejection_reasons: [{ code: "TOTAL_MISMATCH", message: "anything" }],
    });
    const other = actualResult({ status: "rejected", rejection_reasons: [{ code: "MISSING_TOTAL", message: "x" }] });
    expect(scoreInvoice(expected, matching)).toMatchObject({ expectedRejectionCode: "TOTAL_MISMATCH", rejectionCauseMatches: true });
    expect(scoreInvoice(expected, other).rejectionCauseMatches).toBe(false);
    expect(scoreInvoice(expectedInvoice(), actualResult()).rejectionCauseMatches).toBeNull();
  });

  it("counts a failed extraction as wrong on every field", () => {
    const failure: ExtractionFailure = {
      status: "failed",
      error: { code: "LLM_FAILED", reason: "timeout", message: "timed out" },
      processing_metadata: {},
      source_name: "x.txt",
      external_id: null,
    };
    const score = scoreInvoice(expectedInvoice(), failure);
    expect(correctFields(score)).toEqual([]);
    expect(score.fields.total.actual).toBe("failed: LLM_FAILED");
  });
});

describe("rejectionCodeForText", () => {
  it.each([
    ["Line items plus tax do not add up to the stated total.", "TOTAL_MISMATCH"],
    ["Invoice date is not a valid date.", "INVALID_INVOICE_DATE"],
    ["Required field missing: invoice number.", "MISSING_INVOICE_NUMBER"],
    ["Required field missing: supplier name.", "MISSING_SUPPLIER_NAME"],
    ["Required field missing: invoice date.", "MISSING_INVOICE_DATE"],
    ["Required field missing: currency.", "MISSING_CURRENCY"],
    ["Required field missing: total.", "MISSING_TOTAL"],
    ["Something else entirely.", null],
  ])("maps %j to %s", (text, code) => {
    expect(rejectionCodeForText(text)).toBe(code);
  });
});
