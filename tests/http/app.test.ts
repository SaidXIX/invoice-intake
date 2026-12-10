import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { LlmFailedError, LlmUnavailableError } from "../../src/core/errors.js";
import type { ProcessInvoiceOutcome } from "../../src/core/processInvoice.js";
import { MAX_INVOICE_TEXT_LENGTH } from "../../src/core/schema.js";
import type { InvoiceRepository, StoredExtraction } from "../../src/db/repository.js";
import { buildApp } from "../../src/http/app.js";
import { FakeLlmProvider, type FakeStep } from "../../src/llm/fake.js";
import { invoiceDraft, SYNTHETIC_INVOICE_TEXT } from "../helpers/invoice.js";

const URL = "/v1/invoices/extractions";
const USAGE = { inputTokens: 400, outputTokens: 700, cacheReadInputTokens: 1600, cacheCreationInputTokens: 0 };

/** Stores outcomes in memory, shaped like the PostgreSQL repository's results. */
class InMemoryRepository implements InvoiceRepository {
  readonly saved: ProcessInvoiceOutcome[] = [];
  private readonly rows = new Map<string, StoredExtraction>();
  failNextSave = false;

  async save(outcome: ProcessInvoiceOutcome): Promise<StoredExtraction> {
    if (this.failNextSave) throw new Error("database is down");
    this.saved.push(outcome);
    const identity = { id: randomUUID(), created_at: new Date().toISOString() };
    const stored = outcome.kind === "processed" ? { ...identity, ...outcome.result } : { ...identity, ...outcome.failure };
    this.rows.set(stored.id, stored);
    return stored;
  }

  async findById(id: string): Promise<StoredExtraction | null> {
    return this.rows.get(id) ?? null;
  }
}

let app: FastifyInstance | undefined;

function setup(steps: readonly FakeStep[] = [], options: { databaseUp?: boolean } = {}) {
  const provider = new FakeLlmProvider(steps);
  const repository = new InMemoryRepository();
  app = buildApp({
    processDeps: { provider, settings: { cache: true, maxOutputTokens: 8000, amountTolerance: "0.00" } },
    repository,
    checkDatabase: async () => {
      if (options.databaseUp === false) throw new Error("connection refused");
    },
    logger: false,
  });
  return { app, provider, repository };
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("GET /health", () => {
  it("returns 200 when the database answers", async () => {
    const response = await setup().app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", database: "ok" });
  });

  it("returns 503 when the database does not answer", async () => {
    const response = await setup([], { databaseUp: false }).app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: "unavailable", database: "unavailable" });
  });
});

describe("POST /v1/invoices/extractions", () => {
  it("returns 201 with an accepted, stored result", async () => {
    const { app, repository } = setup([{ output: invoiceDraft(), usage: USAGE, model: "claude-opus-5-5" }]);
    const response = await app.inject({
      method: "POST",
      url: URL,
      payload: { text: SYNTHETIC_INVOICE_TEXT, source_name: "a.txt", external_id: "ref-1" },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toMatchObject({
      status: "accepted",
      rejection_reason: null,
      supplier_name: "Acme Supplies Ltd",
      invoice_number: "A-100",
      invoice_date: "2026-05-04",
      currency: "EUR",
      total: 230,
      tax_amount: 30,
      source_name: "a.txt",
      external_id: "ref-1",
      processing_metadata: { provider: "fake", model: "claude-opus-5-5", prompt_version: "extraction.v1" },
    });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(typeof body.created_at).toBe("string");
    expect(repository.saved).toHaveLength(1);
  });

  it("returns 201 for a rejected invoice, with its reasons", async () => {
    const { app } = setup([{ output: invoiceDraft({ total: { raw: "EUR 240.00", value: "240.00" } }) }]);
    const response = await app.inject({ method: "POST", url: URL, payload: { text: SYNTHETIC_INVOICE_TEXT } });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      status: "rejected",
      rejection_reason: "Line items plus tax (230.00) do not equal the stated total (240.00).",
      rejection_reasons: [{ code: "TOTAL_MISMATCH" }],
    });
  });

  it("accepts the invoice as a text/plain body", async () => {
    const { app, provider } = setup([{ output: invoiceDraft() }]);
    const response = await app.inject({
      method: "POST",
      url: URL,
      headers: { "content-type": "text/plain" },
      payload: SYNTHETIC_INVOICE_TEXT,
    });
    expect(response.statusCode).toBe(201);
    expect(provider.requests[0]?.userContent).toContain("Acme Supplies Ltd");
  });

  it.each([
    ["no body", undefined],
    ["text missing", { source_name: "a.txt" }],
    ["text of the wrong type", { text: 42 }],
    ["an unknown field", { text: SYNTHETIC_INVOICE_TEXT, extra: true }],
    ["whitespace-only text", { text: "   \n " }],
  ])("returns 400 INVALID_REQUEST for %s, without calling the provider", async (_label, payload) => {
    const { app, provider, repository } = setup();
    const response = await app.inject({ method: "POST", url: URL, ...(payload === undefined ? {} : { payload }) });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({ code: "INVALID_REQUEST", request_id: expect.any(String) });
    expect(provider.requests).toHaveLength(0);
    expect(repository.saved).toHaveLength(0);
  });

  it("returns 400 for malformed JSON", async () => {
    const response = await setup().app.inject({
      method: "POST",
      url: URL,
      headers: { "content-type": "application/json" },
      payload: '{"text": ',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("INVALID_REQUEST");
  });

  it("returns 413 when the body exceeds 256 KB", async () => {
    const response = await setup().app.inject({ method: "POST", url: URL, payload: { text: "x".repeat(300 * 1024) } });
    expect(response.statusCode).toBe(413);
    expect(response.json().error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("returns 413 when the text exceeds the character limit", async () => {
    const response = await setup().app.inject({
      method: "POST",
      url: URL,
      payload: { text: "x".repeat(MAX_INVOICE_TEXT_LENGTH + 1) },
    });
    expect(response.statusCode).toBe(413);
    expect(response.json().error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it.each([
    ["a provider error", new LlmFailedError("provider_error", "Provider returned 500."), 502, "LLM_FAILED"],
    ["a timeout", new LlmFailedError("timeout", "Provider timed out."), 502, "LLM_FAILED"],
    ["a refusal", { rawText: "", stopReason: "refusal" as const }, 502, "LLM_FAILED"],
    ["malformed output", { rawText: "not json" }, 502, "LLM_FAILED"],
    ["a missing API key", new LlmUnavailableError("not_configured", "ANTHROPIC_API_KEY is not set."), 503, "LLM_UNAVAILABLE"],
  ])("maps %s to %i %s and stores the failure", async (_label, step, status, code) => {
    const { app, repository } = setup([step]);
    const response = await app.inject({ method: "POST", url: URL, payload: { text: SYNTHETIC_INVOICE_TEXT } });

    expect(response.statusCode).toBe(status);
    expect(response.json().error).toMatchObject({ code, request_id: expect.any(String) });
    expect(repository.saved).toHaveLength(1);
    expect(repository.saved[0]?.kind).toBe("failed");
  });

  it("returns 500 when storing the result fails", async () => {
    const { app, repository } = setup([{ output: invoiceDraft() }]);
    repository.failNextSave = true;
    const response = await app.inject({ method: "POST", url: URL, payload: { text: SYNTHETIC_INVOICE_TEXT } });

    expect(response.statusCode).toBe(500);
    expect(response.json().error).toMatchObject({ code: "INTERNAL", message: "The result could not be stored." });
  });

  it("echoes a valid X-Request-Id and generates one otherwise", async () => {
    const { app } = setup([]);
    const echoed = await app.inject({ method: "POST", url: URL, headers: { "x-request-id": "req-123" }, payload: {} });
    expect(echoed.headers["x-request-id"]).toBe("req-123");
    expect(echoed.json().error.request_id).toBe("req-123");

    const generated = await app.inject({ method: "POST", url: URL, headers: { "x-request-id": "bad id!" }, payload: {} });
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("GET /v1/invoices/extractions/:id", () => {
  it("returns a stored result", async () => {
    const { app } = setup([{ output: invoiceDraft() }]);
    const created = (await app.inject({ method: "POST", url: URL, payload: { text: SYNTHETIC_INVOICE_TEXT } })).json();

    const response = await app.inject({ method: "GET", url: `${URL}/${created.id}` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(created);
  });

  it("returns a stored failure", async () => {
    const { app, repository } = setup([new LlmFailedError("timeout", "Provider timed out.")]);
    await app.inject({ method: "POST", url: URL, payload: { text: SYNTHETIC_INVOICE_TEXT } });
    const stored = await repository.save(repository.saved[0] as ProcessInvoiceOutcome);

    const response = await app.inject({ method: "GET", url: `${URL}/${stored.id}` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "failed", error: { code: "LLM_FAILED", reason: "timeout" } });
  });

  it("returns 404 NOT_FOUND for an unknown id", async () => {
    const response = await setup().app.inject({ method: "GET", url: `${URL}/${randomUUID()}` });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("NOT_FOUND");
  });
});
