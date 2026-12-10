import { checkConsistency } from "../consistency.js";
import { groundInvoice } from "../grounding.js";
import type { InvoiceDraft, Warning } from "../schema.js";
import type { CrossCheckValues, NormalizedInvoice, NormalizedLineItem } from "../types.js";
import { normalizeCurrency } from "./currency.js";
import { normalizeInvoiceDate } from "./dates.js";
import { normalizeAmount, parseLocaleAmount } from "./money.js";
import { collapseWhitespace } from "./text.js";

export interface DraftNormalization {
  readonly invoice: NormalizedInvoice;
  readonly crossCheck: CrossCheckValues;
  readonly warnings: readonly Warning[];
}

/**
 * Turns a schema-valid LLM draft into a normalized invoice (SPEC §6.4–§6.8):
 * normalization, then grounding against the source text, then consistency warnings.
 * Deterministic; does not decide acceptance (see `validateInvoice`).
 */
export function normalizeDraft(draft: InvoiceDraft, sourceText: string): DraftNormalization {
  const warnings: Warning[] = [];
  const collect = <T extends { readonly warnings: readonly Warning[] }>(result: T): T => {
    warnings.push(...result.warnings);
    return result;
  };

  const date = collect(normalizeInvoiceDate(draft.invoice_date)).date;
  const currency = collect(normalizeCurrency(draft.currency, sourceText)).code;
  const total = collect(normalizeAmount(draft.total, "total")).value;
  const taxAmount = collect(normalizeAmount(draft.tax_amount, "tax_amount")).value;
  const subtotal = collect(normalizeAmount(draft.subtotal, "subtotal")).value;

  const lineItems: NormalizedLineItem[] = draft.line_items.map((item, index) => {
    const field = (name: string): string => `line_items[${index}].${name}`;
    return {
      description: collapseWhitespace(item.description) ?? "",
      quantity: collect(normalizeAmount(item.quantity, field("quantity"))).value,
      unitPrice: collect(normalizeAmount(item.unit_price, field("unit_price"))).value,
      amount: collect(normalizeAmount(item.amount, field("amount"))).value,
    };
  });

  const customerName = collapseWhitespace(draft.customer_name);
  const grounded = collect(
    groundInvoice(
      {
        supplierName: collapseWhitespace(draft.supplier_name),
        invoiceNumber: collapseWhitespace(draft.invoice_number),
        customerName,
        dateRaw: date.raw,
        amounts: [
          { field: "total", value: total },
          { field: "tax_amount", value: taxAmount },
          ...lineItems.map((item, index) => ({ field: `line_items[${index}].amount`, value: item.amount })),
        ],
      },
      sourceText,
    ),
  );

  const invoice: NormalizedInvoice = {
    supplierName: grounded.supplierName,
    invoiceNumber: grounded.invoiceNumber,
    invoiceDate: date,
    currency,
    total,
    taxAmount,
    lineItems,
  };
  const crossCheck: CrossCheckValues = {
    customerName,
    subtotal,
    taxRatePercent: parseTaxRate(draft.tax_rate_percent),
  };

  warnings.push(...checkConsistency(invoice, crossCheck));
  for (const note of draft.notes) {
    const message = collapseWhitespace(note);
    if (message !== null) warnings.push({ code: "extraction_note", message });
  }

  return { invoice, crossCheck, warnings };
}

function parseTaxRate(rate: string | null): CrossCheckValues["taxRatePercent"] {
  const text = collapseWhitespace(rate);
  return text === null ? null : parseLocaleAmount(text.replace(/%/g, ""));
}
