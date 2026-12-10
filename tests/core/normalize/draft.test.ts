import { describe, expect, it } from "vitest";
import { normalizeDraft } from "../../../src/core/normalize/draft.js";
import { InvoiceDraftSchema } from "../../../src/core/schema.js";
import { validateInvoice } from "../../../src/core/validate.js";
import { d, invoiceDraft, SYNTHETIC_INVOICE_TEXT } from "../../helpers/invoice.js";

const exact = { amountTolerance: d("0.00") };
const run = (draft = invoiceDraft(), text = SYNTHETIC_INVOICE_TEXT) => {
  const normalized = normalizeDraft(draft, text);
  return { ...normalized, validation: validateInvoice(normalized.invoice, exact) };
};

describe("normalizeDraft + validateInvoice", () => {
  it("accepts a consistent synthetic invoice with no warnings", () => {
    const result = run();
    expect(result.validation.status).toBe("accepted");
    expect(result.warnings).toEqual([]);
    expect(result.invoice.supplierName).toBe("Acme Supplies Ltd");
    expect(result.invoice.invoiceDate).toEqual({ state: "valid", iso: "2026-05-04", raw: "2026-05-04" });
    expect(result.invoice.total?.toFixed(2)).toBe("230.00");
    expect(result.crossCheck.taxRatePercent?.toFixed()).toBe("15");
  });

  it("keeps stated values on a total mismatch and rejects", () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace("Total EUR 230.00", "Total EUR 330.00");
    const result = run(invoiceDraft({ total: { raw: "EUR 330.00", value: "330.00" } }), text);
    expect(result.invoice.total?.toFixed(2)).toBe("330.00");
    expect(result.validation.reasons.map((r) => r.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  it("rejects an impossible written date as INVALID_INVOICE_DATE and keeps the text", () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace("2026-05-04", "31/02/2026");
    const result = run(
      invoiceDraft({
        invoice_date: { raw: "31/02/2026", year: 2026, month: 2, day: 31, order_assumed: "DMY", ambiguous: false },
      }),
      text,
    );
    expect(result.invoice.invoiceDate).toEqual({ state: "invalid", iso: null, raw: "31/02/2026" });
    expect(result.validation.reasons.map((r) => r.code)).toEqual(["INVALID_INVOICE_DATE"]);
  });

  it("rejects a missing invoice number as MISSING_INVOICE_NUMBER", () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace("Invoice no. A-100\n", "");
    const result = run(invoiceDraft({ invoice_number: null }), text);
    expect(result.validation.reasons.map((r) => r.code)).toEqual(["MISSING_INVOICE_NUMBER"]);
  });

  it("nulls an invented invoice number and rejects", () => {
    const result = run(invoiceDraft({ invoice_number: "INV-999" }));
    expect(result.invoice.invoiceNumber).toBeNull();
    expect(result.warnings.map((w) => w.code)).toContain("ungrounded_value");
    expect(result.validation.reasons.map((r) => r.code)).toEqual(["MISSING_INVOICE_NUMBER"]);
  });

  it("preserves negative discount lines", () => {
    const text = `${SYNTHETIC_INVOICE_TEXT}\nDiscount 1 x -20.00 -20.00`;
    const draft = invoiceDraft({
      line_items: [
        ...invoiceDraft().line_items,
        {
          description: "Discount",
          quantity: { raw: "1", value: "1" },
          unit_price: { raw: "-20.00", value: "-20.00" },
          amount: { raw: "-20.00", value: "-20.00" },
        },
      ],
      total: { raw: "EUR 210.00", value: "210.00" },
      subtotal: { raw: null, value: null },
      tax_rate_percent: null,
    });
    const result = run(draft, `${text}\nTotal due 210.00`);
    expect(result.invoice.lineItems[2]?.amount?.toFixed(2)).toBe("-20.00");
    expect(result.validation.status).toBe("accepted");
  });

  it("applies the dollar-sign assumption with a warning", () => {
    const text = SYNTHETIC_INVOICE_TEXT.replace(/EUR /g, "$ ");
    const result = run(invoiceDraft({ currency: { raw: "$", iso: "USD" } }), text);
    expect(result.invoice.currency).toBe("USD");
    expect(result.warnings.map((w) => w.code)).toEqual(["currency_assumed_usd"]);
  });

  it("turns model notes into warnings", () => {
    const result = run(invoiceDraft({ notes: ["Total partly illegible", "  "] }));
    expect(result.warnings).toEqual([{ code: "extraction_note", message: "Total partly illegible" }]);
  });

  it("collapses whitespace in names and descriptions", () => {
    const result = run(
      invoiceDraft({
        supplier_name: "  Acme   Supplies Ltd ",
        line_items: [{ ...invoiceDraft().line_items[0]!, description: " Widget \n" }, invoiceDraft().line_items[1]!],
      }),
    );
    expect(result.invoice.supplierName).toBe("Acme Supplies Ltd");
    expect(result.invoice.lineItems[0]?.description).toBe("Widget");
  });
});

describe("InvoiceDraftSchema", () => {
  it("accepts the helper draft and rejects unknown keys", () => {
    expect(InvoiceDraftSchema.safeParse(invoiceDraft()).success).toBe(true);
    expect(InvoiceDraftSchema.safeParse({ ...invoiceDraft(), extra: 1 }).success).toBe(false);
  });

  it("rejects a draft with a missing field", () => {
    const { notes: _notes, ...withoutNotes } = invoiceDraft();
    expect(InvoiceDraftSchema.safeParse(withoutNotes).success).toBe(false);
  });
});
