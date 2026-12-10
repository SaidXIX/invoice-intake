import { Decimal } from "decimal.js";
import type { InvoiceDraft } from "../../src/core/schema.js";
import type { CrossCheckValues, NormalizedInvoice, NormalizedLineItem } from "../../src/core/types.js";

export const d = (value: string): Decimal => new Decimal(value);

export function line(quantity: string, unitPrice: string, amount: string, description = "Item"): NormalizedLineItem {
  return { description, quantity: d(quantity), unitPrice: d(unitPrice), amount: d(amount) };
}

/** A valid, accepted invoice: 2 × 50.00 + 1 × 100.00 = 200.00, tax 30.00, total 230.00. */
export function normalizedInvoice(overrides: Partial<NormalizedInvoice> = {}): NormalizedInvoice {
  return {
    supplierName: "Acme Supplies Ltd",
    invoiceNumber: "A-100",
    invoiceDate: { state: "valid", iso: "2026-05-04", raw: "2026-05-04" },
    currency: "EUR",
    total: d("230.00"),
    taxAmount: d("30.00"),
    lineItems: [line("2", "50.00", "100.00", "Widget"), line("1", "100.00", "100.00", "Service")],
    ...overrides,
  };
}

export function crossCheck(overrides: Partial<CrossCheckValues> = {}): CrossCheckValues {
  return { customerName: "Buyer GmbH", subtotal: null, taxRatePercent: null, ...overrides };
}

/** Synthetic invoice text matching `invoiceDraft()`. Not one of the sample invoices. */
export const SYNTHETIC_INVOICE_TEXT = [
  "Acme Supplies Ltd",
  "Invoice no. A-100",
  "Date: 2026-05-04",
  "Customer: Buyer GmbH",
  "Widget        2 x 50.00     100.00",
  "Service       1 x 100.00    100.00",
  "Subtotal EUR 200.00",
  "VAT 15% EUR 30.00",
  "Total EUR 230.00",
].join("\n");

export function invoiceDraft(overrides: Partial<InvoiceDraft> = {}): InvoiceDraft {
  return {
    supplier_name: "Acme Supplies Ltd",
    customer_name: "Buyer GmbH",
    invoice_number: "A-100",
    invoice_date: { raw: "2026-05-04", year: 2026, month: 5, day: 4, order_assumed: "ISO", ambiguous: false },
    currency: { raw: "EUR", iso: "EUR" },
    total: { raw: "EUR 230.00", value: "230.00" },
    tax_amount: { raw: "EUR 30.00", value: "30.00" },
    subtotal: { raw: "EUR 200.00", value: "200.00" },
    tax_rate_percent: "15",
    line_items: [
      {
        description: "Widget",
        quantity: { raw: "2", value: "2" },
        unit_price: { raw: "50.00", value: "50.00" },
        amount: { raw: "100.00", value: "100.00" },
      },
      {
        description: "Service",
        quantity: { raw: "1", value: "1" },
        unit_price: { raw: "100.00", value: "100.00" },
        amount: { raw: "100.00", value: "100.00" },
      },
    ],
    notes: [],
    ...overrides,
  };
}
