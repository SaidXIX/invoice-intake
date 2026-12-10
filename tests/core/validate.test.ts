import { describe, expect, it } from "vitest";
import { formatRejectionReason, validateInvoice } from "../../src/core/validate.js";
import { d, line, normalizedInvoice } from "../helpers/invoice.js";

const exact = { amountTolerance: d("0.00") };
const codes = (result: ReturnType<typeof validateInvoice>): string[] => result.reasons.map((r) => r.code);

describe("validateInvoice", () => {
  it("accepts a complete invoice whose lines plus tax equal the total", () => {
    expect(validateInvoice(normalizedInvoice(), exact)).toEqual({ status: "accepted", reasons: [] });
  });

  it.each([
    ["supplierName", null, "MISSING_SUPPLIER_NAME"],
    ["invoiceNumber", null, "MISSING_INVOICE_NUMBER"],
    ["currency", null, "MISSING_CURRENCY"],
    ["total", null, "MISSING_TOTAL"],
  ] as const)("rejects when %s is %s with %s", (field, value, code) => {
    const result = validateInvoice(normalizedInvoice({ [field]: value }), exact);
    expect(result.status).toBe("rejected");
    expect(codes(result)).toEqual([code]);
  });

  it("reports MISSING_INVOICE_DATE only when no date was written", () => {
    const result = validateInvoice(
      normalizedInvoice({ invoiceDate: { state: "missing", iso: null, raw: null } }),
      exact,
    );
    expect(codes(result)).toEqual(["MISSING_INVOICE_DATE"]);
  });

  it("reports INVALID_INVOICE_DATE (not missing) for a written but impossible date", () => {
    const result = validateInvoice(
      normalizedInvoice({ invoiceDate: { state: "invalid", iso: null, raw: "31/02/2026" } }),
      exact,
    );
    expect(codes(result)).toEqual(["INVALID_INVOICE_DATE"]);
    expect(result.reasons[0]?.message).toContain("31/02/2026");
  });

  it("rejects when lines plus tax do not equal the total, keeping both figures in the message", () => {
    const invoice = normalizedInvoice({
      lineItems: [line("2", "1450.00", "2900.00"), line("3", "320.00", "960.00")],
      taxAmount: d("579.00"),
      total: d("4539.00"),
    });
    const result = validateInvoice(invoice, exact);
    expect(codes(result)).toEqual(["TOTAL_MISMATCH"]);
    expect(result.reasons[0]?.message).toBe(
      "Line items plus tax (4439.00) do not equal the stated total (4539.00).",
    );
  });

  it("sums discount lines with their sign", () => {
    const invoice = normalizedInvoice({
      lineItems: [line("5", "118.40", "592.00"), line("1", "75.00", "75.00"), line("1", "-50.00", "-50.00")],
      taxAmount: d("123.40"),
      total: d("740.40"),
    });
    expect(validateInvoice(invoice, exact).status).toBe("accepted");
  });

  it("uses exact decimal arithmetic", () => {
    const invoice = normalizedInvoice({
      lineItems: [line("1", "0.10", "0.10"), line("1", "0.20", "0.20")],
      taxAmount: d("0"),
      total: d("0.30"),
    });
    expect(validateInvoice(invoice, exact).status).toBe("accepted");
  });

  it("counts a missing tax as zero", () => {
    expect(validateInvoice(normalizedInvoice({ taxAmount: null, total: d("200.00") }), exact).status).toBe("accepted");
  });

  it("cannot verify the total when a line has no amount", () => {
    const invoice = normalizedInvoice({
      lineItems: [line("1", "100.00", "100.00"), { description: "x", quantity: null, unitPrice: null, amount: null }],
    });
    const result = validateInvoice(invoice, exact);
    expect(codes(result)).toEqual(["TOTAL_MISMATCH"]);
    expect(result.reasons[0]?.message).toContain("line item 2");
  });

  it("skips the total check when the total is missing", () => {
    expect(codes(validateInvoice(normalizedInvoice({ total: null }), exact))).toEqual(["MISSING_TOTAL"]);
  });

  it("applies the configured tolerance", () => {
    const invoice = normalizedInvoice({ total: d("230.01") });
    expect(validateInvoice(invoice, exact).status).toBe("rejected");
    expect(validateInvoice(invoice, { amountTolerance: d("0.01") }).status).toBe("accepted");
  });

  it("reports every failed rule, in the specified order", () => {
    const invoice = normalizedInvoice({
      supplierName: null,
      invoiceNumber: null,
      currency: null,
      invoiceDate: { state: "invalid", iso: null, raw: "99/99/2026" },
      total: d("1.00"),
    });
    expect(codes(validateInvoice(invoice, exact))).toEqual([
      "MISSING_SUPPLIER_NAME",
      "MISSING_INVOICE_NUMBER",
      "MISSING_CURRENCY",
      "INVALID_INVOICE_DATE",
      "TOTAL_MISMATCH",
    ]);
  });

  it("never reports missing and invalid date together", () => {
    for (const state of ["missing", "invalid"] as const) {
      const result = validateInvoice(normalizedInvoice({ invoiceDate: { state, iso: null, raw: state === "invalid" ? "x" : null } }), exact);
      const dateCodes = codes(result).filter((code) => code.includes("INVOICE_DATE"));
      expect(dateCodes).toHaveLength(1);
    }
  });
});

describe("formatRejectionReason", () => {
  it("is null when there are no reasons", () => {
    expect(formatRejectionReason([])).toBeNull();
  });

  it("joins messages with '; '", () => {
    expect(
      formatRejectionReason([
        { code: "MISSING_INVOICE_NUMBER", message: "A." },
        { code: "TOTAL_MISMATCH", message: "B." },
      ]),
    ).toBe("A.; B.");
  });
});
