/**
 * Integration tests against a real PostgreSQL (SPEC §9; decision D5).
 * Run with `npm run db:test:up` then `npm run test:db`. Skipped when TEST_DATABASE_URL is unset.
 * The tests drop and recreate the schema, so never point TEST_DATABASE_URL at a database you care about.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProcessInvoiceOutcome } from "../../src/core/processInvoice.js";
import { runMigrations } from "../../src/db/migrations.js";
import { createPool, type Pool } from "../../src/db/pool.js";
import { PgInvoiceRepository } from "../../src/db/repository.js";
import {
  acceptedOutcome,
  decimalOutcome,
  refusedOutcome,
  rejectedOutcome,
  timeoutOutcome,
} from "../helpers/outcomes.js";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

function publicShape(outcome: ProcessInvoiceOutcome) {
  return outcome.kind === "processed" ? outcome.result : outcome.failure;
}

describe.skipIf(TEST_DATABASE_URL === undefined)("PostgreSQL repository", () => {
  let pool: Pool;
  let repository: PgInvoiceRepository;

  beforeAll(async () => {
    pool = createPool(TEST_DATABASE_URL ?? "");
    await pool.query("DROP TABLE IF EXISTS invoice_extractions, schema_migrations");
    repository = new PgInvoiceRepository(pool);
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("migrations", () => {
    it("applies pending migrations once, then nothing", async () => {
      expect(await runMigrations(pool)).toEqual(["001_init"]);
      expect(await runMigrations(pool)).toEqual([]);
      const { rows } = await pool.query<{ version: string }>("SELECT version FROM schema_migrations");
      expect(rows.map((row) => row.version)).toEqual(["001_init"]);
    });

    it("is safe when several runners start together", async () => {
      const results = await Promise.all([runMigrations(pool), runMigrations(pool), runMigrations(pool)]);
      expect(results).toEqual([[], [], []]);
    });

    it("re-running the SQL itself is harmless (IF NOT EXISTS)", async () => {
      await pool.query("DELETE FROM schema_migrations");
      expect(await runMigrations(pool)).toEqual(["001_init"]);
    });
  });

  describe("save and findById", () => {
    it.each([
      ["accepted", acceptedOutcome],
      ["rejected", rejectedOutcome],
      ["failed (refusal)", refusedOutcome],
      ["failed (timeout, no reply)", timeoutOutcome],
    ])("round-trips a %s outcome", async (_label, makeOutcome) => {
      const outcome = await makeOutcome();
      const saved = await repository.save(outcome);

      expect(saved.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(Number.isNaN(Date.parse(saved.created_at))).toBe(false);
      expect(saved).toEqual({ ...publicShape(outcome), id: saved.id, created_at: saved.created_at });
      expect(await repository.findById(saved.id)).toEqual(saved);
    });

    it("stores a rejection with all reasons, the raw invalid date and a null date", async () => {
      const saved = await repository.save(await rejectedOutcome());
      expect(saved).toMatchObject({
        status: "rejected",
        invoice_date: null,
        invoice_date_raw: "31/02/2026",
      });
      if (saved.status === "failed") throw new Error("unexpected failed row");
      expect(saved.rejection_reasons.map((reason) => reason.code)).toEqual(["INVALID_INVOICE_DATE", "TOTAL_MISMATCH"]);
    });

    it("stores money exactly in numeric columns and as decimal strings in line items", async () => {
      const saved = await repository.save(await decimalOutcome());
      const { rows } = await pool.query<Record<string, string>>(
        `SELECT total::text AS total, tax_amount::text AS tax_amount,
                line_items->0->>'amount' AS first_amount, line_items->0->>'unit_price' AS first_unit_price,
                line_items->1->>'quantity' AS second_quantity
           FROM invoice_extractions WHERE id = $1`,
        [saved.id],
      );
      expect(rows[0]).toEqual({
        total: "1234567.13",
        tax_amount: "0.10",
        first_amount: "0.03",
        first_unit_price: "0.01",
        second_quantity: "1.5",
      });
      const { rows: sums } = await pool.query<{ sum: string }>(
        `SELECT (SELECT sum((item->>'amount')::numeric) FROM jsonb_array_elements(line_items) AS item) + tax_amount AS sum
           FROM invoice_extractions WHERE id = $1`,
        [saved.id],
      );
      expect(sums[0]?.sum).toBe("1234567.13");
    });

    it("stores the audit columns: source text, hash, model output and costs", async () => {
      const outcome = await acceptedOutcome();
      const saved = await repository.save(outcome);
      const { rows } = await pool.query<{
        source_text: string;
        source_sha256: string;
        llm_draft: unknown;
        error: unknown;
        estimated_cost_usd: string;
      }>("SELECT source_text, source_sha256, llm_draft, error, estimated_cost_usd FROM invoice_extractions WHERE id = $1", [
        saved.id,
      ]);
      expect(rows[0]).toMatchObject({
        source_text: outcome.audit.sourceText,
        source_sha256: outcome.audit.sourceSha256,
        llm_draft: outcome.audit.llmOutput,
        error: null,
      });
      expect(rows[0]?.estimated_cost_usd).toMatch(/^\d+\.\d{6}$/);
    });

    it("treats a value containing SQL as data", async () => {
      const outcome = await acceptedOutcome();
      if (outcome.kind !== "processed") throw new Error("expected processed outcome");
      const hostile = "x'); DROP TABLE invoice_extractions; --";
      const saved = await repository.save({ ...outcome, result: { ...outcome.result, supplier_name: hostile } });
      expect((await repository.findById(saved.id))?.status).toBe("accepted");
      expect(saved).toMatchObject({ supplier_name: hostile });
    });

    it("returns null for an unknown id and for a malformed id", async () => {
      expect(await repository.findById("00000000-0000-4000-8000-000000000000")).toBeNull();
      expect(await repository.findById("not-a-uuid")).toBeNull();
    });
  });

  describe("constraints", () => {
    it("rejects an unknown status and a failed row without an error", async () => {
      await expect(
        pool.query("INSERT INTO invoice_extractions (status, source_text, source_sha256) VALUES ('pending', '', $1)", [
          "0".repeat(64),
        ]),
      ).rejects.toThrow(/check constraint/);
      await expect(
        pool.query("INSERT INTO invoice_extractions (status, source_text, source_sha256) VALUES ('failed', '', $1)", [
          "0".repeat(64),
        ]),
      ).rejects.toThrow(/invoice_extractions_error_iff_failed/);
    });
  });
});
