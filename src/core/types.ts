import type { Decimal } from "decimal.js";

/** Internal, normalized invoice. Money stays `Decimal` until the response is serialized. */

export type DateState = "missing" | "invalid" | "valid";

export interface NormalizedInvoiceDate {
  readonly state: DateState;
  /** ISO `YYYY-MM-DD`; null unless `state` is `valid`. */
  readonly iso: string | null;
  /** Date text as written; null only when the invoice has no date (SPEC §6.4). */
  readonly raw: string | null;
}

export interface NormalizedLineItem {
  readonly description: string;
  readonly quantity: Decimal | null;
  readonly unitPrice: Decimal | null;
  readonly amount: Decimal | null;
}

export interface NormalizedInvoice {
  readonly supplierName: string | null;
  readonly invoiceNumber: string | null;
  readonly invoiceDate: NormalizedInvoiceDate;
  readonly currency: string | null;
  readonly total: Decimal | null;
  readonly taxAmount: Decimal | null;
  readonly lineItems: readonly NormalizedLineItem[];
}

/** Values used only for cross-checks and warnings, never for acceptance. */
export interface CrossCheckValues {
  readonly customerName: string | null;
  readonly subtotal: Decimal | null;
  readonly taxRatePercent: Decimal | null;
}
