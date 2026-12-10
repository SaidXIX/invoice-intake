import type { Decimal } from "decimal.js";
import type { Warning } from "./schema.js";

/**
 * Lightweight anti-fabrication checks (SPEC §6.6): does an extracted value occur in the source?
 * Text is compared case-insensitively with all whitespace removed; amounts by digit sequence.
 */

function compact(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/g, "");
}

function digitsOnly(text: string): string {
  return text.replace(/\D/g, "");
}

export function textAppearsInSource(value: string, sourceText: string): boolean {
  const needle = compact(value);
  return needle !== "" && compact(sourceText).includes(needle);
}

/** True when the amount's digits occur in the source, with or without trailing decimals. */
export function amountAppearsInSource(value: Decimal, sourceText: string): boolean {
  const sourceDigits = digitsOnly(sourceText);
  const candidates = [value.abs().toFixed(2), value.abs().toFixed()].map(digitsOnly);
  return candidates.some((candidate) => candidate !== "" && sourceDigits.includes(candidate));
}

export interface GroundingInput {
  readonly supplierName: string | null;
  readonly invoiceNumber: string | null;
  readonly customerName: string | null;
  readonly dateRaw: string | null;
  readonly amounts: ReadonlyArray<{ readonly field: string; readonly value: Decimal | null }>;
}

export interface GroundingResult {
  /** Null when the extracted name does not occur in the source. */
  readonly supplierName: string | null;
  /** Null when the extracted number does not occur in the source. */
  readonly invoiceNumber: string | null;
  readonly warnings: readonly Warning[];
}

export function groundInvoice(input: GroundingInput, sourceText: string): GroundingResult {
  const warnings: Warning[] = [];
  const ungrounded = (field: string, detail: string): void => {
    warnings.push({ code: "ungrounded_value", field, message: `${detail} was not found in the invoice text.` });
  };

  let supplierName = input.supplierName;
  if (supplierName !== null && !textAppearsInSource(supplierName, sourceText)) {
    ungrounded("supplier_name", `Supplier name "${supplierName}"`);
    supplierName = null;
  }

  let invoiceNumber = input.invoiceNumber;
  if (invoiceNumber !== null && !textAppearsInSource(invoiceNumber, sourceText)) {
    ungrounded("invoice_number", `Invoice number "${invoiceNumber}"`);
    invoiceNumber = null;
  }

  if (input.dateRaw !== null && !textAppearsInSource(input.dateRaw, sourceText)) {
    ungrounded("invoice_date", `Date text "${input.dateRaw}"`);
  }

  for (const { field, value } of input.amounts) {
    if (value !== null && !amountAppearsInSource(value, sourceText)) {
      ungrounded(field, `Amount ${value.toFixed()}`);
    }
  }

  if (
    supplierName !== null &&
    input.customerName !== null &&
    compact(supplierName) === compact(input.customerName)
  ) {
    warnings.push({
      code: "supplier_equals_customer",
      field: "supplier_name",
      message: "Supplier and customer names are the same; the supplier may have been misidentified.",
    });
  }

  return { supplierName, invoiceNumber, warnings };
}
