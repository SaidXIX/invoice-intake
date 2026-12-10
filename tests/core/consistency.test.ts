import { describe, expect, it } from "vitest";
import { checkConsistency, sumLineAmounts } from "../../src/core/consistency.js";
import { crossCheck, d, line, normalizedInvoice } from "../helpers/invoice.js";

const codes = (warnings: ReadonlyArray<{ code: string }>): string[] => warnings.map((w) => w.code);

describe("sumLineAmounts", () => {
  it("sums with sign and exact decimals", () => {
    const invoice = normalizedInvoice({
      lineItems: [line("5", "118.40", "592.00"), line("1", "75.00", "75.00"), line("1", "-50.00", "-50.00")],
    });
    expect(sumLineAmounts(invoice)?.toFixed(2)).toBe("617.00");
  });

  it("returns null when a line has no amount", () => {
    const invoice = normalizedInvoice({
      lineItems: [{ description: "x", quantity: null, unitPrice: null, amount: null }],
    });
    expect(sumLineAmounts(invoice)).toBeNull();
  });
});

describe("checkConsistency", () => {
  it("returns no warnings for a consistent invoice", () => {
    expect(checkConsistency(normalizedInvoice(), crossCheck({ subtotal: d("200.00"), taxRatePercent: d("15") }))).toEqual([]);
  });

  it("warns when quantity × unit price differs from the line amount", () => {
    const invoice = normalizedInvoice({ lineItems: [line("3", "10.00", "31.00")] });
    const warnings = checkConsistency(invoice, crossCheck());
    expect(warnings).toMatchObject([{ code: "line_arithmetic_mismatch", field: "line_items[0].amount" }]);
  });

  it("does not flag exact decimal products such as 18450 × 0.08", () => {
    const invoice = normalizedInvoice({ lineItems: [line("18450", "0.08", "1476.00")] });
    expect(codes(checkConsistency(invoice, crossCheck()))).not.toContain("line_arithmetic_mismatch");
  });

  it("warns on subtotal and tax-rate mismatches", () => {
    const warnings = checkConsistency(normalizedInvoice(), crossCheck({ subtotal: d("210.00"), taxRatePercent: d("20") }));
    expect(codes(warnings)).toEqual(["subtotal_mismatch", "tax_rate_mismatch"]);
  });

  it("uses the line sum as tax base when no subtotal is stated", () => {
    expect(checkConsistency(normalizedInvoice(), crossCheck({ taxRatePercent: d("15") }))).toEqual([]);
  });

  it("warns when there are no line items or no tax", () => {
    const warnings = checkConsistency(normalizedInvoice({ lineItems: [], taxAmount: null }), crossCheck());
    expect(codes(warnings)).toEqual(["no_line_items", "tax_not_stated"]);
  });

  it("does not warn for an explicit zero tax", () => {
    const invoice = normalizedInvoice({ taxAmount: d("0"), total: d("200.00") });
    expect(codes(checkConsistency(invoice, crossCheck({ taxRatePercent: d("0") })))).toEqual([]);
  });
});
