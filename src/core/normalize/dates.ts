import type { InvoiceDateDraft, Warning } from "../schema.js";
import type { NormalizedInvoiceDate } from "../types.js";
import { collapseWhitespace } from "./text.js";

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1) return false;
  const monthDays = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
  return monthDays !== undefined && day <= monthDays;
}

export interface DateNormalization {
  readonly date: NormalizedInvoiceDate;
  readonly warnings: readonly Warning[];
}

/**
 * Classifies the invoice date as missing, invalid or valid (SPEC §6.4).
 * Missing means no date text at all; a date that is written but impossible is invalid,
 * and its text is kept in `raw`.
 */
export function normalizeInvoiceDate(draft: InvoiceDateDraft): DateNormalization {
  const raw = collapseWhitespace(draft.raw);
  const { year, month, day } = draft;

  if (raw === null) {
    const hasParts = year !== null || month !== null || day !== null;
    return {
      date: { state: "missing", iso: null, raw: null },
      warnings: hasParts
        ? [
            {
              code: "date_without_source_text",
              field: "invoice_date",
              message: "Date parts were returned without the date text; treated as missing.",
            },
          ]
        : [],
    };
  }

  if (year === null || month === null || day === null || !isValidCalendarDate(year, month, day)) {
    return { date: { state: "invalid", iso: null, raw }, warnings: [] };
  }

  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return {
    date: { state: "valid", iso, raw },
    warnings: draft.ambiguous
      ? [
          {
            code: "date_order_ambiguous",
            field: "invoice_date",
            message: `Day/month order of "${raw}" is ambiguous; read as ${iso}.`,
          },
        ]
      : [],
  };
}
