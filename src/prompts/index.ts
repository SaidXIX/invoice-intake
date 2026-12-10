import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { InvoiceDraftSchema } from "../core/schema.js";

/**
 * Versioned extraction prompts (SPEC §13.2). A version covers the system prompt and the
 * output schema; changing either means a new version, never an in-place edit.
 */
export const PROMPT_VERSIONS = ["extraction.v1"] as const;
export type PromptVersion = (typeof PROMPT_VERSIONS)[number];
export const LATEST_PROMPT_VERSION: PromptVersion = "extraction.v1";

const DRAFT_SCHEMA_NAME = "invoice_draft";

export interface ExtractionPrompt {
  readonly version: PromptVersion;
  readonly systemPrompt: string;
  readonly schemaName: string;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
  /** SHA-256 of the system prompt and schema; changes whenever the cached prefix would. */
  readonly sha256: string;
}

const cache = new Map<PromptVersion, ExtractionPrompt>();

export function isPromptVersion(value: string): value is PromptVersion {
  return (PROMPT_VERSIONS as readonly string[]).includes(value);
}

/** Loads a prompt version (default: latest). Throws for an unknown version. */
export function loadExtractionPrompt(version: string = LATEST_PROMPT_VERSION): ExtractionPrompt {
  if (!isPromptVersion(version)) {
    throw new Error(`Unknown prompt version "${version}". Known: ${PROMPT_VERSIONS.join(", ")}`);
  }
  const cached = cache.get(version);
  if (cached !== undefined) return cached;

  const systemPrompt = readFileSync(new URL(`./${version}.md`, import.meta.url), "utf8")
    .replace(/\r\n/g, "\n")
    .trim();
  const jsonSchema = z.toJSONSchema(InvoiceDraftSchema) as Record<string, unknown>;
  const sha256 = createHash("sha256")
    .update(systemPrompt)
    .update("\n")
    .update(JSON.stringify(jsonSchema))
    .digest("hex");

  const prompt: ExtractionPrompt = { version, systemPrompt, schemaName: DRAFT_SCHEMA_NAME, jsonSchema, sha256 };
  cache.set(version, prompt);
  return prompt;
}

/**
 * Wraps invoice text for the user message. A literal closing tag inside the text is
 * neutralized so the invoice cannot end its own data block early.
 */
export function buildInvoiceUserContent(invoiceText: string): string {
  const safe = invoiceText.replace(/<\/invoice\s*>/gi, "</ invoice>");
  return `<invoice>\n${safe}\n</invoice>`;
}
