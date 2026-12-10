import { Decimal } from "decimal.js";
import { formatMoney, roundMoney } from "./normalize/money.js";
import type { Warning } from "./schema.js";
import type { CrossCheckValues, NormalizedInvoice } from "./types.js";

const TAX_RATE_TOLERANCE = new Decimal("0.01");

/** Sum of line amounts, or null when any line has no amount. */
export function sumLineAmounts(invoice: NormalizedInvoice): Decimal | null {
  let sum = new Decimal(0);
  for (const line of invoice.lineItems) {
    if (line.amount === null) return null;
    sum = sum.plus(line.amount);
  }
  return sum;
}

/** Consistency warnings (SPEC §6.7, §6.8). These never affect the status. */
export function checkConsistency(invoice: NormalizedInvoice, crossCheck: CrossCheckValues): Warning[] {
  const warnings: Warning[] = [];

  if (invoice.lineItems.length === 0) {
    warnings.push({ code: "no_line_items", field: "line_items", message: "No line items were found." });
  }

  invoice.lineItems.forEach((line, index) => {
    if (line.quantity === null || line.unitPrice === null || line.amount === null) return;
    const expected = roundMoney(line.quantity.times(line.unitPrice));
    if (!expected.eq(roundMoney(line.amount))) {
      warnings.push({
        code: "line_arithmetic_mismatch",
        field: `line_items[${index}].amount`,
        message: `Quantity × unit price is ${formatMoney(expected)}, but the line amount is ${formatMoney(line.amount)}.`,
      });
    }
  });

  const lineSum = invoice.lineItems.length > 0 ? sumLineAmounts(invoice) : null;
  if (crossCheck.subtotal !== null && lineSum !== null && !roundMoney(lineSum).eq(roundMoney(crossCheck.subtotal))) {
    warnings.push({
      code: "subtotal_mismatch",
      field: "subtotal",
      message: `Line items add up to ${formatMoney(lineSum)}, but the stated subtotal is ${formatMoney(crossCheck.subtotal)}.`,
    });
  }

  const taxBase = crossCheck.subtotal ?? lineSum;
  if (crossCheck.taxRatePercent !== null && invoice.taxAmount !== null && taxBase !== null) {
    const expectedTax = taxBase.times(crossCheck.taxRatePercent).dividedBy(100);
    if (expectedTax.minus(invoice.taxAmount).abs().gt(TAX_RATE_TOLERANCE)) {
      warnings.push({
        code: "tax_rate_mismatch",
        field: "tax_amount",
        message: `${crossCheck.taxRatePercent.toFixed()}% of ${formatMoney(taxBase)} is ${formatMoney(expectedTax)}, but the stated tax is ${formatMoney(invoice.taxAmount)}.`,
      });
    }
  }

  if (invoice.taxAmount === null) {
    warnings.push({
      code: "tax_not_stated",
      field: "tax_amount",
      message: "No tax amount is stated; it counts as 0 in the total check.",
    });
  }

  return warnings;
}
