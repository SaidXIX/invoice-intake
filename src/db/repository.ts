import { Decimal } from "decimal.js";
import type { ExtractionFailure, ProcessInvoiceOutcome } from "../core/processInvoice.js";
import type {
  InvoiceExtractionResult,
  LineItemResult,
  ProcessingMetadata,
  RejectionReason,
  Warning,
} from "../core/schema.js";
import type { Pool } from "./pool.js";

/** A stored result as returned to callers: the public shape plus storage identity (SPEC §7.2). */
export type StoredProcessedExtraction = InvoiceExtractionResult & { readonly id: string; readonly created_at: string };
export type StoredFailedExtraction = ExtractionFailure & { readonly id: string; readonly created_at: string };
export type StoredExtraction = StoredProcessedExtraction | StoredFailedExtraction;

/** Persistence port used by the HTTP layer and the eval (SPEC §9.2). */
export interface InvoiceRepository {
  save(outcome: ProcessInvoiceOutcome): Promise<StoredExtraction>;
  findById(id: string): Promise<StoredExtraction | null>;
}

const INSERT_COLUMNS = [
  "status",
  "rejection_reason",
  "rejection_reasons",
  "warnings",
  "supplier_name",
  "invoice_number",
  "invoice_date",
  "invoice_date_raw",
  "currency",
  "total",
  "tax_amount",
  "line_items",
  "source_name",
  "external_id",
  "source_text",
  "source_sha256",
  "llm_draft",
  "error",
  "provider",
  "model",
  "prompt_version",
  "attempts",
  "duration_ms",
  "llm_duration_ms",
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
  "estimated_cost_usd",
  "cost_without_cache_usd",
] as const;

type InsertColumn = (typeof INSERT_COLUMNS)[number];

/** One row to insert. Money and costs are decimal strings; jsonb columns are JSON text. */
export type ExtractionInsert = Readonly<Record<InsertColumn, string | number | null>>;

const JSONB_COLUMNS: ReadonlySet<InsertColumn> = new Set([
  "rejection_reasons",
  "warnings",
  "line_items",
  "llm_draft",
  "error",
]);

const RETURNED_COLUMNS = `
  id, created_at, status, rejection_reason, rejection_reasons, warnings,
  supplier_name, invoice_number, to_char(invoice_date, 'YYYY-MM-DD') AS invoice_date, invoice_date_raw,
  currency, total, tax_amount, line_items, source_name, external_id, error,
  provider, model, prompt_version, attempts, duration_ms, llm_duration_ms,
  input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens,
  estimated_cost_usd, cost_without_cache_usd`;

const INSERT_SQL = `
  INSERT INTO invoice_extractions (${INSERT_COLUMNS.join(", ")})
  VALUES (${INSERT_COLUMNS.map((column, index) => `$${index + 1}${JSONB_COLUMNS.has(column) ? "::jsonb" : ""}`).join(", ")})
  RETURNING ${RETURNED_COLUMNS}`;

const SELECT_BY_ID_SQL = `SELECT ${RETURNED_COLUMNS} FROM invoice_extractions WHERE id = $1`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Line item as stored in jsonb: amounts as decimal strings (SPEC §9.1). */
interface StoredLineItem {
  readonly description: string;
  readonly quantity: string | null;
  readonly unit_price: string | null;
  readonly amount: string | null;
}

/** A row as `pg` returns it: numeric as string, jsonb parsed, timestamptz as Date. */
export interface ExtractionRow {
  readonly id: string;
  readonly created_at: Date;
  readonly status: "accepted" | "rejected" | "failed";
  readonly rejection_reason: string | null;
  readonly rejection_reasons: RejectionReason[];
  readonly warnings: Warning[];
  readonly supplier_name: string | null;
  readonly invoice_number: string | null;
  readonly invoice_date: string | null;
  readonly invoice_date_raw: string | null;
  readonly currency: string | null;
  readonly total: string | null;
  readonly tax_amount: string | null;
  readonly line_items: StoredLineItem[];
  readonly source_name: string | null;
  readonly external_id: string | null;
  readonly error: ExtractionFailure["error"] | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly prompt_version: string | null;
  readonly attempts: number | null;
  readonly duration_ms: number | null;
  readonly llm_duration_ms: number | null;
  readonly input_tokens: number | null;
  readonly output_tokens: number | null;
  readonly cache_read_input_tokens: number | null;
  readonly cache_creation_input_tokens: number | null;
  readonly estimated_cost_usd: string | null;
  readonly cost_without_cache_usd: string | null;
}

export class PgInvoiceRepository implements InvoiceRepository {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async save(outcome: ProcessInvoiceOutcome): Promise<StoredExtraction> {
    const insert = outcomeToInsert(outcome);
    const result = await this.pool.query<ExtractionRow>(
      INSERT_SQL,
      INSERT_COLUMNS.map((column) => insert[column]),
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Insert returned no row.");
    return rowToStored(row);
  }

  async findById(id: string): Promise<StoredExtraction | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const result = await this.pool.query<ExtractionRow>(SELECT_BY_ID_SQL, [id]);
    const row = result.rows[0];
    return row === undefined ? null : rowToStored(row);
  }
}

/**
 * Converts a JS number that came from a 2-decimal (or 6-decimal) decimal string back to an
 * exact decimal string. `Decimal` reads the number's shortest round-trip form, so values
 * with up to 15 significant digits are reproduced exactly.
 */
function decimalString(value: number | null | undefined, places?: number): string | null {
  if (value === null || value === undefined) return null;
  const decimal = new Decimal(value);
  return places === undefined ? decimal.toFixed() : decimal.toFixed(places, Decimal.ROUND_HALF_UP);
}

function jsonText(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function metadataColumns(metadata: ProcessingMetadata) {
  return {
    provider: metadata.provider ?? null,
    model: metadata.model ?? null,
    prompt_version: metadata.prompt_version ?? null,
    attempts: metadata.attempts ?? null,
    duration_ms: metadata.duration_ms ?? null,
    llm_duration_ms: metadata.llm_duration_ms ?? null,
    input_tokens: metadata.token_usage?.input_tokens ?? null,
    output_tokens: metadata.token_usage?.output_tokens ?? null,
    cache_read_input_tokens: metadata.token_usage?.cache_read_input_tokens ?? null,
    cache_creation_input_tokens: metadata.token_usage?.cache_creation_input_tokens ?? null,
    estimated_cost_usd: decimalString(metadata.estimated_cost_usd, 6),
    cost_without_cache_usd: decimalString(metadata.cost_without_cache_usd, 6),
  };
}

function lineItemToStored(line: LineItemResult): StoredLineItem {
  return {
    description: line.description,
    quantity: decimalString(line.quantity),
    unit_price: decimalString(line.unit_price, 2),
    amount: decimalString(line.amount, 2),
  };
}

/** Maps an outcome to column values (SPEC §9.1). Pure; exported for unit tests. */
export function outcomeToInsert(outcome: ProcessInvoiceOutcome): ExtractionInsert {
  const audit = {
    source_text: outcome.audit.sourceText,
    source_sha256: outcome.audit.sourceSha256,
    llm_draft: jsonText(outcome.audit.llmOutput),
  };

  if (outcome.kind === "failed") {
    const { failure } = outcome;
    return {
      status: "failed",
      rejection_reason: null,
      rejection_reasons: "[]",
      warnings: "[]",
      supplier_name: null,
      invoice_number: null,
      invoice_date: null,
      invoice_date_raw: null,
      currency: null,
      total: null,
      tax_amount: null,
      line_items: "[]",
      source_name: failure.source_name,
      external_id: failure.external_id,
      ...audit,
      error: JSON.stringify(failure.error),
      ...metadataColumns(failure.processing_metadata),
    };
  }

  const { result } = outcome;
  return {
    status: result.status,
    rejection_reason: result.rejection_reason,
    rejection_reasons: JSON.stringify(result.rejection_reasons),
    warnings: JSON.stringify(result.warnings),
    supplier_name: result.supplier_name,
    invoice_number: result.invoice_number,
    invoice_date: result.invoice_date,
    invoice_date_raw: result.invoice_date_raw,
    currency: result.currency,
    total: decimalString(result.total, 2),
    tax_amount: decimalString(result.tax_amount, 2),
    line_items: JSON.stringify(result.line_items.map(lineItemToStored)),
    source_name: result.source_name,
    external_id: result.external_id,
    ...audit,
    error: null,
    ...metadataColumns(result.processing_metadata),
  };
}

const toNumber = (value: string | null): number | null => (value === null ? null : Number(value));

function metadataFromRow(row: ExtractionRow): ProcessingMetadata {
  const metadata: ProcessingMetadata = {};
  if (row.provider !== null) metadata.provider = row.provider;
  if (row.model !== null) metadata.model = row.model;
  if (row.prompt_version !== null) metadata.prompt_version = row.prompt_version;
  if (row.attempts !== null) metadata.attempts = row.attempts;
  if (row.duration_ms !== null) metadata.duration_ms = row.duration_ms;
  if (row.llm_duration_ms !== null) metadata.llm_duration_ms = row.llm_duration_ms;

  // Token usage is reported together with the model whenever a provider reply arrived.
  if (row.model !== null) {
    const usage: NonNullable<ProcessingMetadata["token_usage"]> = {};
    if (row.input_tokens !== null) usage.input_tokens = row.input_tokens;
    if (row.output_tokens !== null) usage.output_tokens = row.output_tokens;
    if (row.cache_read_input_tokens !== null) usage.cache_read_input_tokens = row.cache_read_input_tokens;
    if (row.cache_creation_input_tokens !== null) usage.cache_creation_input_tokens = row.cache_creation_input_tokens;
    metadata.token_usage = usage;
  }
  if (row.estimated_cost_usd !== null) metadata.estimated_cost_usd = Number(row.estimated_cost_usd);
  if (row.cost_without_cache_usd !== null) metadata.cost_without_cache_usd = Number(row.cost_without_cache_usd);
  return metadata;
}

/** Maps a stored row back to the public shape. Pure; exported for unit tests. */
export function rowToStored(row: ExtractionRow): StoredExtraction {
  const identity = { id: row.id, created_at: row.created_at.toISOString() };
  const processing_metadata = metadataFromRow(row);

  if (row.status === "failed") {
    if (row.error === null) throw new Error(`Failed extraction ${row.id} has no error.`);
    return {
      ...identity,
      status: "failed",
      error: row.error,
      processing_metadata,
      source_name: row.source_name,
      external_id: row.external_id,
    };
  }

  return {
    ...identity,
    status: row.status,
    rejection_reason: row.rejection_reason,
    rejection_reasons: row.rejection_reasons,
    supplier_name: row.supplier_name,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    invoice_date_raw: row.invoice_date_raw,
    currency: row.currency,
    total: toNumber(row.total),
    tax_amount: toNumber(row.tax_amount),
    line_items: row.line_items.map((line) => ({
      description: line.description,
      quantity: toNumber(line.quantity),
      unit_price: toNumber(line.unit_price),
      amount: toNumber(line.amount),
    })),
    warnings: row.warnings,
    processing_metadata,
    source_name: row.source_name,
    external_id: row.external_id,
  };
}
