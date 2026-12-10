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