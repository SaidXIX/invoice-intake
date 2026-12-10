import { describe, expect, it } from "vitest";
import type { ProcessInvoiceOutcome } from "../../src/core/processInvoice.js";
import { listMigrations } from "../../src/db/migrations.js";
import { outcomeToInsert, rowToStored, type ExtractionRow } from "../../src/db/repository.js";
import { acceptedOutcome, decimalOutcome, refusedOutcome, timeoutOutcome } from "../helpers/outcomes.js";

function processed(outcome: ProcessInvoiceOutcome) {
  if (outcome.kind !== "processed") throw new Error("expected processed outcome");
  return outcome;
}

describe("outcomeToInsert", () => {
  it("maps an accepted result with money as decimal strings and the audit columns", async () => {
    const outcome = processed(await acceptedOutcome());
    const insert = outcomeToInsert(outcome);

    expect(insert).toMatchObject({
      status: "accepted",
      rejection_reason: null,
      rejection_reasons: "[]",
      warnings: "[]",
      supplier_name: "Acme Supplies Ltd",
      invoice_number: "A-100",
      invoice_date: "2026-05-04",
      invoice_date_raw: "2026-05-04",
      currency: "EUR",
      total: "230.00",
      tax_amount: "30.00",
      source_name: "synthetic.txt",
      external_id: "ext-1",
      source_text: outcome.audit.sourceText,
      source_sha256: outcome.audit.sourceSha256,
      error: null,
      provider: "fake",
      model: "claude-opus-5-5",
      prompt_version: "extraction.v1",
      attempts: 1,
      input_tokens: 400,
      output_tokens: 700,
      cache_read_input_tokens: 1600,
      cache_creation_input_tokens: 0,
    });
    expect(JSON.parse(String(insert.line_items))).toEqual([
      { description: "Widget", quantity: "2", unit_price: "50.00", amount: "100.00" },
      { description: "Service", quantity: "1", unit_price: "100.00", amount: "100.00" },
    ]);
    expect(JSON.parse(String(insert.llm_draft))).toEqual(outcome.audit.llmOutput);
    expect(insert.estimated_cost_usd).toMatch(/^\d+\.\d{6}$/);
    expect(insert.cost_without_cache_usd).toMatch(/^\d+\.\d{6}$/);
  });

  it("keeps cents exact", async () => {
    const insert = outcomeToInsert(await decimalOutcome());
    expect(insert.total).toBe("1234567.13");
    expect(insert.tax_amount).toBe("0.10");
    expect(JSON.parse(String(insert.line_items))).toEqual([
      { description: "Part A", quantity: "3", unit_price: "0.01", amount: "0.03" },
      { description: "Part B", quantity: "1.5", unit_price: "823044.67", amount: "1234567.00" },
    ]);
  });

  it("maps a refusal to a failed row with its error, usage and raw reply, and no invoice fields", async () => {
    const insert = outcomeToInsert(await refusedOutcome());
    expect(insert).toMatchObject({
      status: "failed",
      rejection_reasons: "[]",
      warnings: "[]",
      line_items: "[]",
      supplier_name: null,
      total: null,
      llm_draft: JSON.stringify(""),
      model: "claude-opus-5-5",
      input_tokens: 400,
    });
    expect(JSON.parse(String(insert.error))).toMatchObject({ code: "LLM_FAILED", reason: "refused" });
  });

  it("maps a provider timeout with no reply to null usage and cost", async () => {
    const insert = outcomeToInsert(await timeoutOutcome());
    expect(insert).toMatchObject({
      status: "failed",
      model: null,
      llm_draft: null,
      input_tokens: null,
      estimated_cost_usd: null,
    });
    expect(JSON.parse(String(insert.error))).toMatchObject({ code: "LLM_FAILED", reason: "timeout" });
  });
});

describe("rowToStored", () => {
  it("refuses a failed row without an error", () => {
    const row = { id: "x", created_at: new Date(), status: "failed", error: null } as unknown as ExtractionRow;
    expect(() => rowToStored(row)).toThrow(/has no error/);
  });
});

describe("listMigrations", () => {
  it("lists the numbered SQL migrations in order", async () => {
    const migrations = await listMigrations();
    expect(migrations.map((migration) => migration.version)).toEqual(["001_init"]);
    expect(migrations[0]?.sql).toContain("CREATE TABLE IF NOT EXISTS invoice_extractions");
  });
});
