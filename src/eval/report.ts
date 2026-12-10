import { Decimal } from "decimal.js";
import type { EvalSummary } from "./run.js";

const percent = (part: number, whole: number): string =>
  whole === 0 ? "-" : `${((part / whole) * 100).toFixed(1)}%`;

const show = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));

const usd = (value: number | Decimal | undefined | null): string =>
  value === undefined || value === null ? "-" : new Decimal(value).toFixed(5);

const count = (value: number | undefined): string => (value === undefined ? "-" : String(value));

function table(rows: ReadonlyArray<readonly string[]>): string[] {
  const widths = rows[0]?.map((_, column) => Math.max(...rows.map((row) => row[column]?.length ?? 0))) ?? [];
  return rows.map((row) => `  ${row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ")}`.trimEnd());
}

/** Plain-text report for stdout (SPEC §10.4). */
export function formatReport(summary: EvalSummary): string {
  const lines: string[] = [];

  lines.push(`Overall (${summary.invoices} invoices)`);
  lines.push(`  invoices fully correct  ${summary.fullyCorrect}/${summary.invoices}`);
  lines.push(
    `  fields correct          ${summary.fieldsCorrect}/${summary.fieldsTotal}  ${percent(summary.fieldsCorrect, summary.fieldsTotal)}`,
  );
  const { accepted, rejected, failed } = summary.statusCounts;
  lines.push(
    `  status                  ${accepted} accepted, ${rejected} rejected, ${failed} failed` +
      `  (expected ${summary.expectedStatusCounts.accepted} accepted, ${summary.expectedStatusCounts.rejected} rejected)`,
  );
  lines.push("");

  lines.push("Field accuracy");
  const fieldWidth = Math.max(...summary.fields.map((field) => field.field.length));
  for (const field of summary.fields) {
    lines.push(
      `  ${field.field.padEnd(fieldWidth)}  ${`${field.correct}/${field.total}`.padStart(5)}  ${percent(field.correct, field.total).padStart(6)}`,
    );
    for (const miss of field.misses) {
      lines.push(`      ✗ ${miss.file}: expected ${show(miss.expected)}, got ${show(miss.actual)}`);
    }
  }
  lines.push(`  ${"rejection cause".padEnd(fieldWidth)}  ${summary.rejectionCause.matched}/${summary.rejectionCause.total} match`);
  lines.push("");

  const model = summary.models.join(", ") || "unknown";
  const prompt = summary.promptVersions.join(", ") || "unknown";
  lines.push(`Cost per invoice (model ${model}, prompt ${prompt})`);
  const rows: string[][] = [["file", "status", "in", "cache_r", "cache_w", "out", "ms", "cost_usd", "no_cache_usd"]];
  for (const row of summary.costRows) {
    const usage = row.metadata.token_usage ?? {};
    rows.push([
      row.file,
      row.status,
      count(usage.input_tokens),
      count(usage.cache_read_input_tokens),
      count(usage.cache_creation_input_tokens),
      count(usage.output_tokens),
      count(row.metadata.duration_ms),
      usd(row.metadata.estimated_cost_usd),
      usd(row.metadata.cost_without_cache_usd),
    ]);
  }
  const priced = summary.invoices - summary.unpricedInvoices;
  rows.push(["TOTAL", "", "", "", "", "", "", usd(summary.totalCostUsd), usd(summary.totalCostWithoutCacheUsd)]);
  rows.push([
    "mean / invoice",
    "",
    "",
    "",
    "",
    "",
    "",
    usd(summary.totalCostUsd?.div(priced)),
    usd(summary.totalCostWithoutCacheUsd?.div(priced)),
  ]);
  lines.push(...table(rows));
  if (summary.unpricedInvoices > 0) {
    lines.push(`  ${summary.unpricedInvoices} invoice(s) have no cost estimate and are excluded from the totals.`);
  }

  const { cache } = summary;
  if (cache === null) {
    lines.push("  Prompt caching: cache usage not reported.");
  } else {
    const saving =
      summary.totalCostUsd !== null && summary.totalCostWithoutCacheUsd !== null
        ? summary.totalCostWithoutCacheUsd.minus(summary.totalCostUsd)
        : null;
    const savingText =
      saving === null || summary.totalCostWithoutCacheUsd === null || summary.totalCostWithoutCacheUsd.isZero()
        ? ""
        : `; estimated saving ${usd(saving)} USD (${percent(saving.toNumber(), summary.totalCostWithoutCacheUsd.toNumber())})`;
    lines.push(
      `  Prompt caching: ${cache.requestsReadingCache}/${cache.requests} requests read from cache; ` +
        `cached input tokens ${cache.cacheReadTokens} (${percent(cache.cacheReadTokens, cache.totalInputTokens)} of input)${savingText}.`,
    );
  }

  return lines.join("\n");
}
