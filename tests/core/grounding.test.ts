import { describe, expect, it } from "vitest";
import {
  amountAppearsInSource,
  groundInvoice,
  textAppearsInSource,
  type GroundingInput,
} from "../../src/core/grounding.js";
import { d } from "../helpers/invoice.js";

const TEXT = "Demo Fournitures SARL\nFACTURE N° F-2026/0457\nTotal TTC : 320 824,00 DA\nQty 18450 @ 0.08";

function input(overrides: Partial<GroundingInput> = {}): GroundingInput {
  return {
    supplierName: "Demo Fournitures SARL",
    invoiceNumber: "F-2026/0457",
    customerName: "Demo Client Ltd",
    dateRaw: null,
    amounts: [],
    ...overrides,
  };
}

describe("textAppearsInSource", () => {
  it("ignores case and whitespace", () => {
    expect(textAppearsInSource("demo  fournitures sarl", TEXT)).toBe(true);
    expect(textAppearsInSource("F - 2026/0457", TEXT)).toBe(true);
    expect(textAppearsInSource("INV-0001", TEXT)).toBe(false);
    expect(textAppearsInSource("   ", TEXT)).toBe(false);
  });
});

describe("amountAppearsInSource", () => {
  it("matches digit sequences regardless of formatting", () => {
    expect(amountAppearsInSource(d("320824.00"), TEXT)).toBe(true);
    expect(amountAppearsInSource(d("18450"), TEXT)).toBe(true);
    expect(amountAppearsInSource(d("0.08"), TEXT)).toBe(true);
    expect(amountAppearsInSource(d("-0.08"), TEXT)).toBe(true);
    expect(amountAppearsInSource(d("999.99"), TEXT)).toBe(false);
  });
});

describe("groundInvoice", () => {
  it("keeps grounded values without warnings", () => {
    expect(groundInvoice(input({ amounts: [{ field: "total", value: d("320824") }] }), TEXT)).toEqual({
      supplierName: "Demo Fournitures SARL",
      invoiceNumber: "F-2026/0457",
      warnings: [],
    });
  });

  it("nulls a supplier name or invoice number that is not in the text", () => {
    const result = groundInvoice(input({ supplierName: "Invented Corp", invoiceNumber: "X-1" }), TEXT);
    expect(result.supplierName).toBeNull();
    expect(result.invoiceNumber).toBeNull();
    expect(result.warnings.map((w) => [w.code, w.field])).toEqual([
      ["ungrounded_value", "supplier_name"],
      ["ungrounded_value", "invoice_number"],
    ]);
  });

  it("only warns for ungrounded dates and amounts", () => {
    const result = groundInvoice(
      input({ dateRaw: "01/01/2026", amounts: [{ field: "total", value: d("12.34") }, { field: "tax_amount", value: null }] }),
      TEXT,
    );
    expect(result.supplierName).not.toBeNull();
    expect(result.warnings.map((w) => w.field)).toEqual(["invoice_date", "total"]);
  });

  it("warns when supplier and customer are the same", () => {
    const result = groundInvoice(input({ customerName: "demo fournitures sarl" }), TEXT);
    expect(result.warnings).toMatchObject([{ code: "supplier_equals_customer" }]);
  });
});
