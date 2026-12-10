import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LlmFailedError } from "../../src/core/errors.js";
import type { ProcessInvoiceDeps, ProcessInvoiceOutcome } from "../../src/core/processInvoice.js";
import type { InvoiceDraft } from "../../src/core/schema.js";
import type { InvoiceRepository, StoredExtraction } from "../../src/db/repository.js";
import { formatReport } from "../../src/eval/report.js";
import { EvalSetupError, loadSamples, runEval, summarizeEval } from "../../src/eval/run.js";
import type { ExpectedInvoice } from "../../src/eval/score.js";
import { FakeLlmProvider, type FakeStep } from "../../src/llm/fake.js";

const USAGE_FIRST = { inputTokens: 300, outputTokens: 600, cacheReadInputTokens: 0, cacheCreationInputTokens: 2000 };
const USAGE_CACHED = { inputTokens: 300, outputTokens: 600, cacheReadInputTokens: 2000, cacheCreationInputTokens: 0 };

const money = (value: number | null) => {
  const text = value === null ? null : value.toFixed(2);
  return { raw: text, value: text };
};

/**
 * Test scaffolding only: a draft that reports the expected values, as a perfect model would.
 * It feeds the fake provider so the real pipeline and scoring run offline; it is never a prompt.
 */
function perfectDraft(expected: ExpectedInvoice, text: string): InvoiceDraft {
  const invalidDate = expected.status === "rejected" && expected.invoice_date === null ? /\d{2}\/\d{2}\/\d{4}/.exec(text)?.[0] : undefined;
  const [year, month, day] = (invalidDate === undefined ? (expected.invoice_date ?? "") : invalidDate.split("/").reverse().join("-"))
    .split("-")
    .map(Number);
  return {
    supplier_name: expected.supplier_name,
    customer_name: null,
    invoice_number: expected.invoice_number,
    invoice_date:
      expected.invoice_date === null && invalidDate === undefined
        ? { raw: null, year: null, month: null, day: null, order_assumed: null, ambiguous: false }
        : {
            raw: invalidDate ?? expected.invoice_date,
            year: year ?? null,
            month: month ?? null,
            day: day ?? null,
            order_assumed: invalidDate === undefined ? "ISO" : "DMY",
            ambiguous: false,
          },
    currency: { raw: expected.currency, iso: expected.currency },
    total: money(expected.total),
    tax_amount: money(expected.tax_amount),
    subtotal: { raw: null, value: null },
    tax_rate_percent: null,
    line_items: expected.line_items.map((line) => ({
      description: line.description,
      quantity: { raw: String(line.quantity), value: String(line.quantity) },
      unit_price: money(line.unit_price),
      amount: money(line.amount),
    })),
    notes: [],
  };
}

function deps(steps: readonly FakeStep[]): ProcessInvoiceDeps {
  return {
    provider: new FakeLlmProvider(steps),
    settings: { cache: true, maxOutputTokens: 8000, amountTolerance: "0.00" },
  };
}

class RecordingRepository implements InvoiceRepository {
  readonly saved: ProcessInvoiceOutcome[] = [];
  async save(outcome: ProcessInvoiceOutcome): Promise<StoredExtraction> {
    this.saved.push(outcome);
    const identity = { id: `id-${this.saved.length}`, created_at: "2026-12-10T00:00:00.000Z" };
    return outcome.kind === "processed" ? { ...identity, ...outcome.result } : { ...identity, ...outcome.failure };
  }
  async findById(): Promise<StoredExtraction | null> {
    return null;
  }
}

const tempDirs: string[] = [];
async function sampleDir(expected: unknown, files: readonly string[]): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "eval-"));
  tempDirs.push(dir);
  await mkdir(path.join(dir, "invoices"));
  await writeFile(path.join(dir, "expected.json"), JSON.stringify(expected));
  for (const file of files) await writeFile(path.join(dir, "invoices", file), "text");
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("loadSamples", () => {
  it("loads the ten samples with their expected entries", async () => {
    const samples = await loadSamples("samples");
    expect(samples.map((sample) => sample.expected.file)).toEqual(
      Array.from({ length: 10 }, (_, index) => `invoice_${String(index + 1).padStart(2, "0")}.txt`),
    );
    expect(samples.every((sample) => sample.text.length > 0)).toBe(true);
  });

  it("reports files without entries and entries without files", async () => {
    const samples = await loadSamples("samples");
    const entry = { ...samples[0]!.expected, file: "only_in_json.txt" };
    const dir = await sampleDir([entry], ["only_on_disk.txt"]);
    await expect(loadSamples(dir)).rejects.toThrow(
      /only_on_disk\.txt has no entry in expected\.json; only_in_json\.txt is in expected\.json but not in invoices/,
    );
  });

  it("rejects a malformed expected.json and a missing directory", async () => {
    await expect(loadSamples(await sampleDir({ not: "an array" }, []))).rejects.toThrow(EvalSetupError);
    await expect(loadSamples(path.join(tmpdir(), "does-not-exist-eval"))).rejects.toThrow(EvalSetupError);
  });
});

describe("runEval on the sample set (fake provider)", () => {
  it("scores a perfect extraction at 100% through the real pipeline, stores every result and reports cost", async () => {
    const samples = await loadSamples("samples");
    const steps = samples.map((sample, index) => ({
      output: perfectDraft(sample.expected, sample.text),
      usage: index === 0 ? USAGE_FIRST : USAGE_CACHED,
      model: "claude-opus-5-5",
    }));
    const repository = new RecordingRepository();

    const results = await runEval(samples, { processDeps: deps(steps), repository });
    const summary = summarizeEval(results);

    expect(summary.fields.filter((field) => field.correct !== 10)).toEqual([]);
    expect(summary).toMatchObject({
      invoices: 10,
      fullyCorrect: 10,
      statusCounts: { accepted: 7, rejected: 3, failed: 0 },
      expectedStatusCounts: { accepted: 7, rejected: 3 },
      rejectionCause: { matched: 3, total: 3 },
      unpricedInvoices: 0,
      cache: { requestsReadingCache: 9, requests: 10, cacheReadTokens: 18000, totalInputTokens: 23000 },
    });
    expect(repository.saved).toHaveLength(10);
    expect(summary.totalCostUsd?.toNumber()).toBeLessThan(summary.totalCostWithoutCacheUsd?.toNumber() ?? 0);

    const report = formatReport(summary);
    expect(report).toContain("invoices fully correct  10/10");
    expect(report).toContain("7 accepted, 3 rejected, 0 failed");
    expect(report).toMatch(/supplier_name\s+10\/10\s+100\.0%/);
    expect(report).toMatch(/rejection cause\s+3\/3 match/);
    expect(report).toMatch(/TOTAL\s+\d+\.\d{5}\s+\d+\.\d{5}/);
    expect(report).toContain("9/10 requests read from cache");
  });

  it("counts a failed extraction as wrong everywhere and keeps going", async () => {
    const samples = (await loadSamples("samples")).slice(0, 2);
    const results = await runEval(samples, {
      processDeps: deps([
        new LlmFailedError("timeout", "Provider timed out."),
        { output: perfectDraft(samples[1]!.expected, samples[1]!.text), model: "unpriced-model" },
      ]),
      repository: null,
    });
    const summary = summarizeEval(results);

    expect(summary.statusCounts).toEqual({ accepted: 1, rejected: 0, failed: 1 });
    expect(summary.fields.every((field) => field.correct === 1)).toBe(true);
    expect(summary.totalCostUsd).toBeNull();
    expect(summary.cache).toBeNull();

    const report = formatReport(summary);
    expect(report).toContain("✗ invoice_01.txt: expected Example Stationery Co., got failed: LLM_FAILED");
    expect(report).toContain("2 invoice(s) have no cost estimate");
    expect(report).toContain("cache usage not reported");
  });

  it("stops with a setup error when storing fails", async () => {
    const samples = (await loadSamples("samples")).slice(0, 1);
    const failing: InvoiceRepository = {
      save: async () => {
        throw new Error("connection refused");
      },
      findById: async () => null,
    };
    await expect(
      runEval(samples, { processDeps: deps([{ output: perfectDraft(samples[0]!.expected, samples[0]!.text) }]), repository: failing }),
    ).rejects.toThrow(/Storing the result for invoice_01\.txt failed/);
  });
});
