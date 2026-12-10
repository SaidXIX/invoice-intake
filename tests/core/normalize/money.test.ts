import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import {
  formatMoney,
  normalizeAmount,
  parseCanonicalDecimal,
  parseLocaleAmount,
  roundMoney,
} from "../../../src/core/normalize/money.js";

const asString = (value: Decimal | null): string | null => (value === null ? null : value.toFixed());

describe("parseLocaleAmount", () => {
  it.each([
    ["1,842.30", "1842.3"],
    ["269 600,00", "269600"],
    ["269 600,00", "269600"],
    ["1.234,56", "1234.56"],
    ["1'234.50", "1234.5"],
    ["18450", "18450"],
    ["0.08", "0.08"],
    ["0,080", "0.08"],
    ["12,5", "12.5"],
    ["1,234", "1234"],
    ["1.234.567", "1234567"],
    ["1,234,567.89", "1234567.89"],
    ["1 234 567", "1234567"],
    ["-50.00", "-50"],
    ["−50.00", "-50"],
    ["50.00-", "-50"],
    ["(50.00)", "-50"],
    ["EUR -50.00", "-50"],
    ["$ 480.00", "480"],
    ["US$ 1,986.60", "1986.6"],
    ["U.S.$ 480.00", "480"],
    ["116 000,00 DA", "116000"],
    ["SR 2,386.25.", "2386.25"],
    ["€ 4,320.00", "4320"],
  ])("parses %j as %s", (raw, expected) => {
    expect(asString(parseLocaleAmount(raw))).toBe(expected);
  });

  it.each([
    [""],
    ["abc"],
    ["VAT 15% 240.30"],
    ["3 x 160.00"],
    ["1,2,3"],
    ["12.34.5,6,7"],
    [".50"],
    ["1-2"],
  ])("returns null for %j", (raw) => {
    expect(parseLocaleAmount(raw)).toBeNull();
  });

  it("strips trailing punctuation before parsing", () => {
    expect(asString(parseLocaleAmount("1.234,"))).toBe("1234");
  });
});

describe("parseCanonicalDecimal", () => {
  it("accepts the canonical form only", () => {
    expect(asString(parseCanonicalDecimal("1842.30"))).toBe("1842.3");
    expect(asString(parseCanonicalDecimal("-50"))).toBe("-50");
    expect(parseCanonicalDecimal("1,842.30")).toBeNull();
    expect(parseCanonicalDecimal("1e3")).toBeNull();
    expect(parseCanonicalDecimal("")).toBeNull();
  });
});

describe("roundMoney / formatMoney", () => {
  it("rounds half-up to 2 places without float error", () => {
    expect(formatMoney(new Decimal("2.345"))).toBe("2.35");
    expect(formatMoney(new Decimal("-2.345"))).toBe("-2.35");
    expect(formatMoney(new Decimal("18450").times("0.08"))).toBe("1476.00");
    expect(roundMoney(new Decimal("0.1").plus("0.2")).eq("0.3")).toBe(true);
  });
});

describe("normalizeAmount", () => {
  it("uses the value when raw and value agree", () => {
    const result = normalizeAmount({ raw: "1,842.30", value: "1842.30" }, "total");
    expect(asString(result.value)).toBe("1842.3");
    expect(result.warnings).toEqual([]);
  });

  it("prefers the raw text and warns when they disagree", () => {
    const result = normalizeAmount({ raw: "4,539.00", value: "4439.00" }, "total");
    expect(asString(result.value)).toBe("4539");
    expect(result.warnings).toMatchObject([{ code: "value_mismatch", field: "total" }]);
  });

  it("keeps the model's sign when only the sign differs (discount lines)", () => {
    const result = normalizeAmount({ raw: "50.00", value: "-50.00" }, "line_items[2].amount");
    expect(asString(result.value)).toBe("-50");
    expect(result.warnings).toEqual([]);
  });

  it("falls back to the raw text when the value is malformed", () => {
    const result = normalizeAmount({ raw: "269 600,00 DA", value: "269 600,00" }, "total");
    expect(asString(result.value)).toBe("269600");
  });

  it("uses the value when the raw text is not a clean amount", () => {
    const result = normalizeAmount({ raw: "VAT 15% 240.30", value: "240.30" }, "tax_amount");
    expect(asString(result.value)).toBe("240.3");
    expect(result.warnings).toEqual([]);
  });

  it("returns null without a warning when nothing was extracted", () => {
    expect(normalizeAmount({ raw: null, value: null }, "total")).toEqual({ value: null, warnings: [] });
    expect(normalizeAmount({ raw: "  ", value: null }, "total")).toEqual({ value: null, warnings: [] });
  });

  it("returns null with a warning when text was present but unreadable", () => {
    const result = normalizeAmount({ raw: "see attached", value: "n/a" }, "total");
    expect(result.value).toBeNull();
    expect(result.warnings).toMatchObject([{ code: "unparseable_value", field: "total" }]);
  });
});
