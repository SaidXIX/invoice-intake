import { describe, expect, it } from "vitest";
import {
  isLeapYear,
  isValidCalendarDate,
  normalizeInvoiceDate,
} from "../../../src/core/normalize/dates.js";
import type { InvoiceDateDraft } from "../../../src/core/schema.js";

function dateDraft(overrides: Partial<InvoiceDateDraft>): InvoiceDateDraft {
  return {
    raw: null,
    year: null,
    month: null,
    day: null,
    order_assumed: null,
    ambiguous: false,
    ...overrides,
  };
}

describe("isLeapYear / isValidCalendarDate", () => {
  it("handles leap years", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(isValidCalendarDate(2024, 2, 29)).toBe(true);
    expect(isValidCalendarDate(2026, 2, 29)).toBe(false);
  });

  it("rejects impossible or out-of-range dates", () => {
    expect(isValidCalendarDate(2026, 2, 31)).toBe(false);
    expect(isValidCalendarDate(2026, 4, 31)).toBe(false);
    expect(isValidCalendarDate(2026, 13, 1)).toBe(false);
    expect(isValidCalendarDate(2026, 0, 1)).toBe(false);
    expect(isValidCalendarDate(2026, 1, 0)).toBe(false);
    expect(isValidCalendarDate(1899, 12, 31)).toBe(false);
    expect(isValidCalendarDate(2101, 1, 1)).toBe(false);
    expect(isValidCalendarDate(2026, 12, 31)).toBe(true);
  });
});

describe("normalizeInvoiceDate", () => {
  it.each([
    ["2026-10-05", 2026, 10, 5, "2026-10-05"],
    ["14 October 2026", 2026, 10, 14, "2026-10-14"],
    ["Oct 28, 2026", 2026, 10, 28, "2026-10-28"],
    ["03/11/2026", 2026, 11, 3, "2026-11-03"],
    ["12.11.2026", 2026, 11, 12, "2026-11-12"],
  ])("accepts %j as %s", (raw, year, month, day, iso) => {
    const result = normalizeInvoiceDate(dateDraft({ raw, year, month, day }));
    expect(result.date).toEqual({ state: "valid", iso, raw });
    expect(result.warnings).toEqual([]);
  });

  it("treats no date text as missing", () => {
    const result = normalizeInvoiceDate(dateDraft({}));
    expect(result.date).toEqual({ state: "missing", iso: null, raw: null });
    expect(result.warnings).toEqual([]);
  });

  it("treats whitespace-only date text as missing", () => {
    expect(normalizeInvoiceDate(dateDraft({ raw: "   " })).date.state).toBe("missing");
  });

  it("treats date parts without date text as missing, with a warning", () => {
    const result = normalizeInvoiceDate(dateDraft({ year: 2026, month: 11, day: 3 }));
    expect(result.date).toEqual({ state: "missing", iso: null, raw: null });
    expect(result.warnings).toMatchObject([{ code: "date_without_source_text" }]);
  });

  it("treats an impossible written date as invalid and keeps its text", () => {
    const result = normalizeInvoiceDate(
      dateDraft({ raw: "31/02/2026", year: 2026, month: 2, day: 31, order_assumed: "DMY" }),
    );
    expect(result.date).toEqual({ state: "invalid", iso: null, raw: "31/02/2026" });
  });

  it("treats unreadable date text as invalid, not missing", () => {
    expect(normalizeInvoiceDate(dateDraft({ raw: "TBC" })).date).toEqual({
      state: "invalid",
      iso: null,
      raw: "TBC",
    });
  });

  it("treats a month-and-year-only date as invalid", () => {
    const result = normalizeInvoiceDate(dateDraft({ raw: "November 2026", year: 2026, month: 11 }));
    expect(result.date.state).toBe("invalid");
  });

  it("accepts 29 February only in leap years", () => {
    expect(normalizeInvoiceDate(dateDraft({ raw: "29/02/2024", year: 2024, month: 2, day: 29 })).date.state).toBe("valid");
    expect(normalizeInvoiceDate(dateDraft({ raw: "29/02/2026", year: 2026, month: 2, day: 29 })).date.state).toBe("invalid");
  });

  it("warns when the day/month order is ambiguous", () => {
    const result = normalizeInvoiceDate(
      dateDraft({ raw: "03/11/2026", year: 2026, month: 11, day: 3, ambiguous: true }),
    );
    expect(result.date.state).toBe("valid");
    expect(result.warnings).toMatchObject([{ code: "date_order_ambiguous", field: "invoice_date" }]);
  });
});
