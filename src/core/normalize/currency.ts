import type { CurrencyDraft, Warning } from "../schema.js";
import { collapseWhitespace } from "./text.js";

/** Active ISO 4217 currency codes. */
const ISO_4217_CODES: ReadonlySet<string> = new Set([
  "AED", "AFN", "ALL", "AMD", "ANG", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT",
  "BGN", "BHD", "BIF", "BMD", "BND", "BOB", "BRL", "BSD", "BTN", "BWP", "BYN", "BZD", "CAD",
  "CDF", "CHF", "CLP", "CNY", "COP", "CRC", "CUP", "CVE", "CZK", "DJF", "DKK", "DOP", "DZD",
  "EGP", "ERN", "ETB", "EUR", "FJD", "FKP", "GBP", "GEL", "GHS", "GIP", "GMD", "GNF", "GTQ",
  "GYD", "HKD", "HNL", "HTG", "HUF", "IDR", "ILS", "INR", "IQD", "IRR", "ISK", "JMD", "JOD",
  "JPY", "KES", "KGS", "KHR", "KMF", "KPW", "KRW", "KWD", "KYD", "KZT", "LAK", "LBP", "LKR",
  "LRD", "LSL", "LYD", "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU", "MUR", "MVR",
  "MWK", "MXN", "MYR", "MZN", "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "OMR", "PAB", "PEN",
  "PGK", "PHP", "PKR", "PLN", "PYG", "QAR", "RON", "RSD", "RUB", "RWF", "SAR", "SBD", "SCR",
  "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SVC", "SYP", "SZL", "THB",
  "TJS", "TMT", "TND", "TOP", "TRY", "TTD", "TWD", "TZS", "UAH", "UGX", "USD", "UYU", "UZS",
  "VES", "VND", "VUV", "WST", "XAF", "XCD", "XCG", "XOF", "XPF", "YER", "ZAR", "ZMW", "ZWG",
]);

/**
 * Generic currency symbols and common local abbreviations (keys upper-cased).
 * Only unambiguous markers; a bare "$" is handled by the dollar-sign assumption instead.
 */
const SYMBOL_TO_ISO: ReadonlyMap<string, string> = new Map([
  ["€", "EUR"], ["£", "GBP"], ["₹", "INR"], ["₩", "KRW"], ["₺", "TRY"], ["₽", "RUB"],
  ["₪", "ILS"], ["₫", "VND"], ["₱", "PHP"], ["฿", "THB"], ["₴", "UAH"], ["₦", "NGN"],
  ["US$", "USD"], ["U.S.$", "USD"], ["C$", "CAD"], ["CA$", "CAD"], ["A$", "AUD"],
  ["AU$", "AUD"], ["NZ$", "NZD"], ["S$", "SGD"], ["HK$", "HKD"], ["NT$", "TWD"],
  ["R$", "BRL"], ["MX$", "MXN"],
  ["SR", "SAR"], ["DA", "DZD"], ["DHS", "AED"], ["QR", "QAR"], ["KD", "KWD"], ["BD", "BHD"],
  ["ZŁ", "PLN"], ["KČ", "CZK"], ["FT", "HUF"], ["LEI", "RON"], ["RM", "MYR"], ["RP", "IDR"],
  ["DT", "TND"],
]);

/** Explicit evidence of which dollar currency an invoice uses. */
const DOLLAR_EVIDENCE: ReadonlyArray<{ readonly code: string; readonly pattern: RegExp }> = [
  { code: "USD", pattern: /\bUSD\b|\bUS\s?\$|\bU\.S\.\s?\$|\bU\.?S\.? dollars?\b/i },
  { code: "CAD", pattern: /\bCAD\b|\bCA?\$|\bCanadian dollars?\b/i },
  { code: "AUD", pattern: /\bAUD\b|\bAU?\$|\bAustralian dollars?\b/i },
  { code: "NZD", pattern: /\bNZD\b|\bNZ\$|\bNew Zealand dollars?\b/i },
  { code: "SGD", pattern: /\bSGD\b|\bS\$|\bSingapore dollars?\b/i },
  { code: "HKD", pattern: /\bHKD\b|\bHK\$|\bHong Kong dollars?\b/i },
  { code: "TWD", pattern: /\bTWD\b|\bNT\$|\bTaiwan(ese)? dollars?\b/i },
  { code: "MXN", pattern: /\bMXN\b|\bMX\$|\bMexican pesos?\b/i },
];

const DOLLAR_CODES: ReadonlySet<string> = new Set(DOLLAR_EVIDENCE.map((entry) => entry.code));

export const ASSUMED_USD_MESSAGE =
  "Bare '$' interpreted as USD by assumption; the invoice does not state which dollar currency.";

export function isIsoCurrencyCode(code: string): boolean {
  return ISO_4217_CODES.has(code);
}

function toIsoCode(value: string | null): string | null {
  const code = collapseWhitespace(value)?.toUpperCase() ?? null;
  return code !== null && ISO_4217_CODES.has(code) ? code : null;
}

function findDollarEvidence(sourceText: string): Set<string> {
  return new Set(
    DOLLAR_EVIDENCE.filter((entry) => entry.pattern.test(sourceText)).map((entry) => entry.code),
  );
}

export interface CurrencyNormalization {
  readonly code: string | null;
  readonly warnings: readonly Warning[];
}

/**
 * Resolves the ISO 4217 code (SPEC §6.4). A bare "$" with no explicit evidence in the text
 * becomes USD by documented assumption, always with the `currency_assumed_usd` warning,
 * whether USD came from the model or from this fallback.
 */
export function normalizeCurrency(draft: CurrencyDraft, sourceText: string): CurrencyNormalization {
  const raw = collapseWhitespace(draft.raw);
  const modelCode = toIsoCode(draft.iso);

  const dollarIsAmbiguous =
    raw === "$" || (raw === null && modelCode !== null && DOLLAR_CODES.has(modelCode));
  if (dollarIsAmbiguous) return resolveDollar(modelCode, sourceText);

  const rawCode = toIsoCode(raw);
  if (rawCode !== null) {
    const warnings: Warning[] =
      modelCode !== null && modelCode !== rawCode
        ? [
            {
              code: "value_mismatch",
              field: "currency",
              message: `Model currency ${modelCode} differs from the code "${raw}" in the text; using ${rawCode}.`,
            },
          ]
        : [];
    return { code: rawCode, warnings };
  }
  if (modelCode !== null) return { code: modelCode, warnings: [] };

  const mapped = raw === null ? undefined : SYMBOL_TO_ISO.get(raw.toUpperCase());
  if (mapped !== undefined) return { code: mapped, warnings: [] };

  return {
    code: null,
    warnings:
      raw === null
        ? []
        : [
            {
              code: "currency_unrecognized",
              field: "currency",
              message: `Could not map "${raw}" to an ISO 4217 currency code.`,
            },
          ],
  };
}

function resolveDollar(modelCode: string | null, sourceText: string): CurrencyNormalization {
  const evidence = findDollarEvidence(sourceText);
  if (modelCode !== null && evidence.has(modelCode)) return { code: modelCode, warnings: [] };
  const [onlyMatch] = evidence;
  if (evidence.size === 1 && onlyMatch !== undefined) return { code: onlyMatch, warnings: [] };
  return {
    code: "USD",
    warnings: [{ code: "currency_assumed_usd", field: "currency", message: ASSUMED_USD_MESSAGE }],
  };
}
