import { Decimal } from "decimal.js";
import type { AmountDraft, Warning } from "../schema.js";
import { collapseWhitespace } from "./text.js";

const CANONICAL_DECIMAL = /^-?\d+(\.\d+)?$/;
const GROUPED_INTEGER = /^\d{1,3}([., ]\d{3})+$/;

/** Rounds half-up to 2 places, for output and comparison only (SPEC §8.2). */
export function roundMoney(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function formatMoney(value: Decimal): string {
  return value.toFixed(2, Decimal.ROUND_HALF_UP);
}

/** Parses the model's canonical form: `-?\d+(\.\d+)?`, no thousands separators. */
export function parseCanonicalDecimal(value: string): Decimal | null {
  const trimmed = value.trim();
  return CANONICAL_DECIMAL.test(trimmed) ? new Decimal(trimmed) : null;
}

/**
 * Parses an amount as written on an invoice, inferring separators (SPEC §6.5):
 * `1,842.30`, `269 600,00`, `1.234,56`, `EUR -50.00`, `(50.00)`, `$ 480.00`.
 * Returns null when the text is not a single, well-formed amount.
 */
export function parseLocaleAmount(raw: string): Decimal | null {
  let text = raw
    .replace(/[   ']/g, " ")
    .replace(/−/g, "-")
    .replace(/[\p{Sc}\p{L}]/gu, "")
    .trim();

  let negative = false;
  if (text.startsWith("(") && text.endsWith(")")) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (text.startsWith("-") || text.endsWith("-")) {
    negative = !negative;
    text = text.replace(/^-\s*|\s*-$/g, "");
  }
  // Leftovers of stripped currency tokens ("U.S.$" → "..") and sentence-final punctuation.
  text = text.replace(/^[.,]+\s+/, "").replace(/[.,]+$/, "").trim();

  if (!/^\d[\d., ]*$/.test(text)) return null;

  const decimalSeparator = findDecimalSeparator(text);
  let integerPart = text;
  let fractionPart = "";
  if (decimalSeparator !== null) {
    const index = text.lastIndexOf(decimalSeparator);
    integerPart = text.slice(0, index);
    fractionPart = text.slice(index + 1);
    if (!/^\d+$/.test(fractionPart)) return null;
  }

  if (!/^\d+$/.test(integerPart)) {
    if (!GROUPED_INTEGER.test(integerPart)) return null;
    const separators = new Set(integerPart.replace(/\d/g, ""));
    if (separators.size !== 1) return null;
  }

  const digits = integerPart.replace(/[., ]/g, "");
  const value = new Decimal(fractionPart === "" ? digits : `${digits}.${fractionPart}`);
  return negative ? value.negated() : value;
}

/** Decides which character, if any, is the decimal separator. */
function findDecimalSeparator(text: string): "." | "," | null {
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) return lastDot > lastComma ? "." : ",";
  if (lastDot < 0 && lastComma < 0) return null;

  const separator = lastDot >= 0 ? "." : ",";
  const parts = text.split(separator);
  if (parts.length > 2) return null; // repeated: thousands grouping, e.g. 1,234,567

  const [before = "", after = ""] = parts;
  // One separator followed by exactly 3 digits is a thousands separator ("1,234"),
  // unless the integer part is zero ("0.080").
  const isThousands = after.length === 3 && before.replace(/ /g, "") !== "0";
  return isThousands ? null : separator;
}

export interface AmountNormalization {
  readonly value: Decimal | null;
  readonly warnings: readonly Warning[];
}

/**
 * Combines the model's canonical value with a deterministic parse of the raw text.
 * The raw text wins on disagreement, except for sign: whether a line is a discount is a
 * reading of the layout, which the model's value captures better than a bare raw number.
 */
export function normalizeAmount(draft: AmountDraft, field: string): AmountNormalization {
  const raw = collapseWhitespace(draft.raw);
  const fromValue = draft.value === null ? null : parseCanonicalDecimal(draft.value);
  const fromRaw = raw === null ? null : parseLocaleAmount(raw);

  if (fromRaw !== null && fromValue !== null) {
    if (fromRaw.eq(fromValue)) return { value: fromRaw, warnings: [] };
    if (fromRaw.abs().eq(fromValue.abs())) return { value: fromValue, warnings: [] };
    return {
      value: fromRaw,
      warnings: [
        {
          code: "value_mismatch",
          field,
          message: `Model value ${fromValue.toFixed()} differs from the text "${raw}"; using the text.`,
        },
      ],
    };
  }
  if (fromRaw !== null) return { value: fromRaw, warnings: [] };
  if (fromValue !== null) return { value: fromValue, warnings: [] };

  if (raw !== null || collapseWhitespace(draft.value) !== null) {
    return {
      value: null,
      warnings: [
        {
          code: "unparseable_value",
          field,
          message: `Could not read a number from "${raw ?? draft.value}".`,
        },
      ],
    };
  }
  return { value: null, warnings: [] };
}
