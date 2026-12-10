import { LlmFailedError } from "../../src/core/errors.js";
import { processInvoice, type ProcessInvoiceOutcome } from "../../src/core/processInvoice.js";
import { FakeLlmProvider, type FakeStep } from "../../src/llm/fake.js";
import { invoiceDraft, SYNTHETIC_INVOICE_TEXT } from "./invoice.js";

const USAGE = { inputTokens: 400, outputTokens: 700, cacheReadInputTokens: 1600, cacheCreationInputTokens: 0 };

/** Runs the real `processInvoice` with one scripted provider step. */
async function outcomeFor(step: FakeStep, text = SYNTHETIC_INVOICE_TEXT): Promise<ProcessInvoiceOutcome> {
  let tick = 0;
  return processInvoice(
    { text, source_name: "synthetic.txt", external_id: "ext-1" },
    {
      provider: new FakeLlmProvider([step]),
      settings: { cache: true, maxOutputTokens: 8000, amountTolerance: "0.00" },
      now: () => (tick += 10),
    },
  );
}

export const acceptedOutcome = (): Promise<ProcessInvoiceOutcome> =>
  outcomeFor({ output: invoiceDraft(), usage: USAGE, model: "claude-opus-5-5" });

/** Total mismatch plus an invalid date, with the raw date kept. */
export const rejectedOutcome = (): Promise<ProcessInvoiceOutcome> =>
  outcomeFor({
    output: invoiceDraft({
      invoice_date: { raw: "31/02/2026", year: 2026, month: 2, day: 31, order_assumed: "DMY", ambiguous: false },
      total: { raw: "EUR 240.00", value: "240.00" },
    }),
    usage: USAGE,
    model: "claude-opus-5-5",
  });

/** Cents that binary floating point cannot represent exactly. */
export const decimalOutcome = (): Promise<ProcessInvoiceOutcome> =>
  outcomeFor({
    output: invoiceDraft({
      total: { raw: "1234567.13", value: "1234567.13" },
      tax_amount: { raw: "0.10", value: "0.10" },
      subtotal: { raw: null, value: null },
      tax_rate_percent: null,
      line_items: [
        {
          description: "Part A",
          quantity: { raw: "3", value: "3" },
          unit_price: { raw: "0.01", value: "0.01" },
          amount: { raw: "0.03", value: "0.03" },
        },
        {
          description: "Part B",
          quantity: { raw: "1.5", value: "1.5" },
          unit_price: { raw: "823044.6667", value: "823044.6667" },
          amount: { raw: "1234567.00", value: "1234567.00" },
        },
      ],
    }),
    model: "claude-opus-5-5",
  });

/** The model replied but refused: usage and cost are known. */
export const refusedOutcome = (): Promise<ProcessInvoiceOutcome> =>
  outcomeFor({ rawText: "", stopReason: "refusal", usage: USAGE, model: "claude-opus-5-5" });

/** No reply at all: no model, usage or cost. */
export const timeoutOutcome = (): Promise<ProcessInvoiceOutcome> =>
  outcomeFor(new LlmFailedError("timeout", "Provider timed out."));
