# Changelog

Notable changes made during the project.

## [Unreleased]

## Phase 0 - Project scaffold
- Initialized TypeScript project with strict configuration.
- Added Zod environment validation.
- Configured Vitest and build scripts.

## Phase 1 - Core domain logic
- Added invoice schemas and domain types.
- Implemented money, date and currency normalization.
- Added grounding, consistency and validation.
- Added token-based cost calculation.

## Phase 2 - LLM integration
- Added the `LlmProvider` interface and a scripted fake provider for offline tests.
- Added the Anthropic adapter: structured JSON output from the Zod draft schema, prompt caching on the stable system prompt, usage, stop-reason and error mapping.
- Added typed LLM errors (`LlmUnavailableError`, `LlmFailedError`).
- Added versioned prompt `extraction.v1` with a loader, schema generation and a pinned hash.
- Build now copies prompt templates to `dist/`.

## Phase 3 - Invoice orchestration
- Added `processInvoice`: input checks, prompt loading, one provider call, schema check, normalization, grounding, validation, metadata and cost.
- LLM refusals, malformed output (not JSON, schema mismatch, cut off at the token limit) and provider failures are returned as `failed` outcomes with an error code and reason; no repair attempts or extra retries.
- Added the public result and processing-metadata schemas, and `InvalidInputError` for unusable input.
- Results include an audit part (source text, hash, model output) for storage in Phase 4.
## Phase 4 - Database
- Added migration `001_init.sql`: the `invoice_extractions` table (SPEC §9.1) with `numeric` money, jsonb line items (amounts as decimal strings), rejection reasons, warnings, processing metadata and audit columns (source text, SHA-256, model output, error), plus the status, duplicate-lookup and hash indexes.
- Added a minimal migration runner with `schema_migrations`, one transaction per migration and an advisory lock; safe to run repeatedly or concurrently. `npm run migrate` runs it.
- Added `PgInvoiceRepository` with `save` and `findById` for accepted, rejected and failed outcomes, using parameterized SQL only.
- Added Docker Compose services for PostgreSQL: `db` for development and a throwaway `test-db` for integration tests (`npm run db:test:up`, `npm run test:db`); no local PostgreSQL needed.
- Added offline mapping tests and database integration tests (skipped when `TEST_DATABASE_URL` is unset).
