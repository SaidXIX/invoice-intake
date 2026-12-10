import { Decimal } from "decimal.js";
import { formatMoney, roundMoney } from "./normalize/money.js";
import type { InvoiceStatus, RejectionReason } from "./schema.js";
import type { NormalizedInvoice } from "./types.js";

export interface ValidationOptions {
  /** Allowed difference between (line items + tax) and total, in currency units (SPEC §8.2). */
  readonly amountTolerance: Decimal;
}

export interface ValidationResult {
  readonly status: InvoiceStatus;
  readonly reasons: readonly RejectionReason[];
}

/**
 * Deterministic acceptance rules (SPEC §8.1). Pure: no I/O, clock or LLM.
 * Every failed rule adds a reason. Rules run in the reporting order of SPEC §7.2
 * (missing fields, invalid date, arithmetic), which matches `REJECTION_CODES`.
 */
export function validateInvoice(invoice: NormalizedInvoice, options: ValidationOptions): ValidationResult {
  const reasons: RejectionReason[] = [];

  if (invoice.supplierName === null) {
    reasons.push({ code: "MISSING_SUPPLIER_NAME", message: "Required field missing: supplier name." });
  }
  if (invoice.invoiceNumber === null) {
    reasons.push({ code: "MISSING_INVOICE_NUMBER", message: "Required field missing: invoice number." });
  }
  if (invoice.invoiceDate.state === "missing") {
    reasons.push({ code: "MISSING_INVOICE_DATE", message: "Required field missing: invoice date." });
  }
  if (invoice.currency === null) {
    reasons.push({ code: "MISSING_CURRENCY", message: "Required field missing or unrecognized: currency." });
  }
  if (invoice.total === null) {
    reasons.push({ code: "MISSING_TOTAL", message: "Required field missing: total." });
  }
  if (invoice.invoiceDate.state === "invalid") {
    reasons.push({
      code: "INVALID_INVOICE_DATE",
      message: `Invoice date is not a valid date ("${invoice.invoiceDate.raw ?? ""}").`,
    });
  }
  if (invoice.total !== null) {
    const mismatch = checkTotal(invoice, invoice.total, options.amountTolerance);
    if (mismatch !== null) reasons.push(mismatch);
  }

  return { status: reasons.length === 0 ? "accepted" : "rejected", reasons };
}

function checkTotal(invoice: NormalizedInvoice, total: Decimal, tolerance: Decimal): RejectionReason | null {
  let lineSum = new Decimal(0);
  for (const [index, line] of invoice.lineItems.entries()) {
    if (line.amount === null) {
      return {
        code: "TOTAL_MISMATCH",
        message: `Cannot verify the total: line item ${index + 1} has no amount.`,
      };
    }
    lineSum = lineSum.plus(line.amount);
  }

  // An absent tax counts as 0 (SPEC §6.8); the warning is added by the consistency checks.
  const computed = roundMoney(lineSum.plus(invoice.taxAmount ?? 0));
  const stated = roundMoney(total);
  if (computed.minus(stated).abs().lte(tolerance)) return null;

  return {
    code: "TOTAL_MISMATCH",
    message: `Line items plus tax (${formatMoney(computed)}) do not equal the stated total (${formatMoney(stated)}).`,
  };
}

/** Joins reason messages for the `rejection_reason` field; null when accepted (SPEC §7.2). */
export function formatRejectionReason(reasons: readonly RejectionReason[]): string | null {
  return reasons.length === 0 ? null : reasons.map((reason) => reason.message).join("; ");
}
