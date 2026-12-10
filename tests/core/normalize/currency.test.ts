import { describe, expect, it } from "vitest";
import { normalizeCurrency } from "../../../src/core/normalize/currency.js";

const NO_EVIDENCE = "INVOICE\n1. Service - 1 x $ 100.00 = $ 100.00\nAmount payable: $ 100.00";

describe("normalizeCurrency", () => {
  it.each([
    [{ raw: "SAR", iso: "SAR" }, "SAR"],
    [{ raw: "sar", iso: null }, "SAR"],
    [{ raw: "€", iso: "EUR" }, "EUR"],
    [{ raw: "€", iso: null }, "EUR"],
    [{ raw: "US$", iso: null }, "USD"],
    [{ raw: "US$", iso: "USD" }, "USD"],
    [{ raw: "SR", iso: null }, "SAR"],
    [{ raw: "DA", iso: null }, "DZD"],
    [{ raw: "zł", iso: null }, "PLN"],
    [{ raw: "SR", iso: "SAR" }, "SAR"],
  ])("maps %j to %s without warnings", (draft, expected) => {
    expect(normalizeCurrency(draft, "invoice text")).toEqual({ code: expected, warnings: [] });
  });

  it("prefers an ISO code written in the text over a different model code", () => {
    const result = normalizeCurrency({ raw: "EUR", iso: "USD" }, "Total EUR 10.00");
    expect(result.code).toBe("EUR");
    expect(result.warnings).toMatchObject([{ code: "value_mismatch", field: "currency" }]);
  });

  it("returns null for an unknown currency, with a warning", () => {
    const result = normalizeCurrency({ raw: "XYZ", iso: "XYZ" }, "Total XYZ 10");
    expect(result.code).toBeNull();
    expect(result.warnings).toMatchObject([{ code: "currency_unrecognized" }]);
  });

  it("returns null without a warning when no currency was seen", () => {
    expect(normalizeCurrency({ raw: null, iso: null }, "text")).toEqual({ code: null, warnings: [] });
  });

  describe("dollar-sign assumption (SPEC §6.4)", () => {
    it("reads a bare $ as USD with a warning when the model returned USD", () => {
      const result = normalizeCurrency({ raw: "$", iso: "USD" }, NO_EVIDENCE);
      expect(result.code).toBe("USD");
      expect(result.warnings).toMatchObject([{ code: "currency_assumed_usd", field: "currency" }]);
    });

    it("reads a bare $ as USD with a warning when the model returned nothing", () => {
      const result = normalizeCurrency({ raw: "$", iso: null }, NO_EVIDENCE);
      expect(result.code).toBe("USD");
      expect(result.warnings).toMatchObject([{ code: "currency_assumed_usd" }]);
    });

    it("applies the assumption when the model guessed a dollar code with no raw symbol", () => {
      const result = normalizeCurrency({ raw: null, iso: "USD" }, NO_EVIDENCE);
      expect(result.warnings).toMatchObject([{ code: "currency_assumed_usd" }]);
    });

    it("uses explicit USD evidence without a warning", () => {
      const text = `${NO_EVIDENCE}\nAll amounts in USD.`;
      expect(normalizeCurrency({ raw: "$", iso: "USD" }, text)).toEqual({ code: "USD", warnings: [] });
    });

    it("uses a currency name in the text over the assumption", () => {
      const text = `${NO_EVIDENCE}\nAll amounts in Canadian dollars.`;
      expect(normalizeCurrency({ raw: "$", iso: null }, text)).toEqual({ code: "CAD", warnings: [] });
    });

    it("accepts a non-USD dollar code from the model only with evidence", () => {
      expect(normalizeCurrency({ raw: "$", iso: "AUD" }, `${NO_EVIDENCE} (AUD)`)).toEqual({
        code: "AUD",
        warnings: [],
      });
      const unsupported = normalizeCurrency({ raw: "$", iso: "AUD" }, NO_EVIDENCE);
      expect(unsupported.code).toBe("USD");
      expect(unsupported.warnings).toMatchObject([{ code: "currency_assumed_usd" }]);
    });

    it("does not treat US$ as a bare dollar", () => {
      expect(normalizeCurrency({ raw: "US$", iso: "USD" }, "Currency: US$")).toEqual({
        code: "USD",
        warnings: [],
      });
    });

    it("falls back to the assumption when the evidence names several dollar currencies", () => {
      const text = `${NO_EVIDENCE}\nPrices in USD or CAD on request.`;
      const result = normalizeCurrency({ raw: "$", iso: null }, text);
      expect(result.code).toBe("USD");
      expect(result.warnings).toMatchObject([{ code: "currency_assumed_usd" }]);
    });
  });
});
