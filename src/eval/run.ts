import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Decimal } from "decimal.js";
import { processInvoice, type ExtractionFailure, type ProcessInvoiceDeps } from "../core/processInvoice.js";
import type { InvoiceExtractionResult, ProcessingMetadata } from "../core/schema.js";
import type { InvoiceRepository } from "../db/repository.js";
import { ExpectedFileSchema, SCORED_FIELDS, scoreInvoice, type ExpectedInvoice, type InvoiceScore, type ScoredField } from "./score.js";

/** A problem that stops the run before or during processing (SPEC §10.2, exit code non-zero). */
export class EvalSetupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "EvalSetupError";
  }
}

export interface Sample {
  readonly expected: ExpectedInvoice;
  readonly text: string;
}

/** Reads `expected.json` and the invoice files; every file needs an entry and vice versa. */
export async function loadSamples(samplesDir: string): Promise<Sample[]> {
  const invoicesDir = path.join(samplesDir, "invoices");
  let expectedJson: unknown;
  let files: string[];
  try {
    expectedJson = JSON.parse(await readFile(path.join(samplesDir, "expected.json"), "utf8"));
    files = (await readdir(invoicesDir)).filter((name) => name.endsWith(".txt"));
  } catch (error) {
    throw new EvalSetupError(`Cannot read samples from ${samplesDir}.`, { cause: error });
  }

  const parsed = ExpectedFileSchema.safeParse(expectedJson);
  if (!parsed.success) throw new EvalSetupError("expected.json does not have the expected shape.");

  const expectedFiles = new Set(parsed.data.map((entry) => entry.file));
  const problems = [
    ...files.filter((file) => !expectedFiles.has(file)).map((file) => `${file} has no entry in expected.json`),
    ...[...expectedFiles].filter((file) => !files.includes(file)).map((file) => `${file} is in expected.json but not in invoices/`),
  ];
  if (problems.length > 0) throw new EvalSetupError(`Sample set is inconsistent: ${problems.join("; ")}.`);

  return Promise.all(
    parsed.data.map(async (expected) => ({ expected, text: await readFile(path.join(invoicesDir, expected.file), "utf8") })),
  );
}

export interface EvalInvoiceResult {
  readonly file: string;
  readonly actual: InvoiceExtractionResult | ExtractionFailure;
  readonly score: InvoiceScore;
}

export interface EvalOptions {
  readonly processDeps: ProcessInvoiceDeps;
  /** Null when results are not stored (`--no-persist`). */
  readonly repository: InvoiceRepository | null;
  readonly onInvoiceDone?: (result: EvalInvoiceResult) => void;
}

/**
 * Runs each sample through `processInvoice`, the same path as the API, one at a time so the
 * first request writes the prompt cache and later ones read it (SPEC §10.2).
 */
export async function runEval(samples: readonly Sample[], options: EvalOptions): Promise<EvalInvoiceResult[]> {
  const results: EvalInvoiceResult[] = [];
  for (const sample of samples) {
    const outcome = await processInvoice({ text: sample.text, source_name: sample.expected.file }, options.processDeps);
    if (options.repository !== null) {
      try {
        await options.repository.save(outcome);
      } catch (error) {
        throw new EvalSetupError(`Storing the result for ${sample.expected.file} failed.`, { cause: error });
      }
    }
    const actual = outcome.kind === "processed" ? outcome.result : outcome.failure;
    const result = { file: sample.expected.file, actual, score: scoreInvoice(sample.expected, actual) };
    results.push(result);
    options.onInvoiceDone?.(result);
  }
  return results;
}

export interface FieldSummary {
  readonly field: ScoredField;
  readonly correct: number;
  readonly total: number;
  readonly misses: ReadonlyArray<{ readonly file: string; readonly expected: unknown; readonly actual: unknown }>;
}

export interface CostRow {
  readonly file: string;
  readonly status: string;
  readonly metadata: ProcessingMetadata;
}

export interface EvalSummary {
  readonly invoices: number;
  readonly fullyCorrect: number;
  readonly fieldsCorrect: number;
  readonly fieldsTotal: number;
  readonly fields: readonly FieldSummary[];
  readonly statusCounts: Readonly<Record<"accepted" | "rejected" | "failed", number>>;
  readonly expectedStatusCounts: Readonly<Record<"accepted" | "rejected", number>>;
  readonly rejectionCause: { readonly matched: number; readonly total: number };
  readonly models: readonly string[];
  readonly promptVersions: readonly string[];
  readonly costRows: readonly CostRow[];
  /** Null when no invoice had a price (unknown model or no reply). */
  readonly totalCostUsd: Decimal | null;
  readonly totalCostWithoutCacheUsd: Decimal | null;
  /** Invoices without a cost estimate; excluded from the totals. */
  readonly unpricedInvoices: number;
  readonly cache: CacheSummary | null;
}

export interface CacheSummary {
  readonly requestsReadingCache: number;
  readonly requests: number;
  readonly cacheReadTokens: number;
  readonly totalInputTokens: number;
}

/** Aggregates per-invoice scores and metadata for the report (SPEC §10.4, §13.4). */
export function summarizeEval(results: readonly EvalInvoiceResult[]): EvalSummary {
  const fields = SCORED_FIELDS.map((field): FieldSummary => {
    const scores = results.map((result) => ({ file: result.file, ...result.score.fields[field] }));
    return {
      field,
      correct: scores.filter((score) => score.correct).length,
      total: scores.length,
      misses: scores
        .filter((score) => !score.correct)
        .map(({ file, expected, actual }) => ({ file, expected, actual })),
    };
  });

  const statusCounts = { accepted: 0, rejected: 0, failed: 0 };
  const expectedStatusCounts = { accepted: 0, rejected: 0 };
  for (const result of results) {
    statusCounts[result.actual.status] += 1;
    const expectedStatus = result.score.fields.status.expected;
    if (expectedStatus === "accepted" || expectedStatus === "rejected") expectedStatusCounts[expectedStatus] += 1;
  }

  const causes = results.map((result) => result.score.rejectionCauseMatches).filter((value) => value !== null);
  const metadata = results.map((result) => result.actual.processing_metadata);
  const priced = metadata.filter((entry) => entry.estimated_cost_usd !== undefined);
  const sum = (values: ReadonlyArray<number | undefined>): Decimal =>
    values.reduce<Decimal>((total, value) => total.plus(value ?? 0), new Decimal(0));

  const withCacheFields = metadata.filter(
    (entry) =>
      entry.token_usage?.cache_read_input_tokens !== undefined ||
      entry.token_usage?.cache_creation_input_tokens !== undefined,
  );
  const usage = (entry: ProcessingMetadata) => entry.token_usage ?? {};

  return {
    invoices: results.length,
    fullyCorrect: results.filter((result) => SCORED_FIELDS.every((field) => result.score.fields[field].correct)).length,
    fieldsCorrect: fields.reduce((total, field) => total + field.correct, 0),
    fieldsTotal: fields.reduce((total, field) => total + field.total, 0),
    fields,
    statusCounts,
    expectedStatusCounts,
    rejectionCause: { matched: causes.filter(Boolean).length, total: causes.length },
    models: [...new Set(metadata.flatMap((entry) => (entry.model === undefined ? [] : [entry.model])))],
    promptVersions: [...new Set(metadata.flatMap((entry) => (entry.prompt_version === undefined ? [] : [entry.prompt_version])))],
    costRows: results.map((result) => ({
      file: result.file,
      status: result.actual.status,
      metadata: result.actual.processing_metadata,
    })),
    totalCostUsd: priced.length === 0 ? null : sum(priced.map((entry) => entry.estimated_cost_usd)),
    totalCostWithoutCacheUsd: priced.length === 0 ? null : sum(priced.map((entry) => entry.cost_without_cache_usd)),
    unpricedInvoices: results.length - priced.length,
    cache:
      withCacheFields.length === 0
        ? null
        : {
            requestsReadingCache: withCacheFields.filter((entry) => (usage(entry).cache_read_input_tokens ?? 0) > 0).length,
            requests: withCacheFields.length,
            cacheReadTokens: sum(withCacheFields.map((entry) => usage(entry).cache_read_input_tokens)).toNumber(),
            totalInputTokens: sum(
              withCacheFields.flatMap((entry) => [
                usage(entry).input_tokens,
                usage(entry).cache_read_input_tokens,
                usage(entry).cache_creation_input_tokens,
              ]),
            ).toNumber(),
          },
  };
}
