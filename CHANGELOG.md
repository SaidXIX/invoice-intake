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

## Phase 5 - HTTP API
- Added the Fastify app (SPEC §7, §11.3): `GET /health` (checks the database), `POST /v1/invoices/extractions` (JSON or `text/plain`, 256 KB limit) and `GET /v1/invoices/extractions/:id`.
- Accepted and rejected invoices return 201 with the stored result; failed extractions are stored and return 502 `LLM_FAILED` or 503 `LLM_UNAVAILABLE`; bad input returns 400, oversize input 413, an unknown id 404 `NOT_FOUND`, and a storage failure 500.
- Every response carries `X-Request-Id` (reused from the request when valid). Logs are structured JSON and never include the invoice text.
- Added `src/server.ts`: loads config, runs migrations at startup, then serves. Starts without an API key (extraction then returns 503). Added `npm run dev` and `npm start`.
- Added endpoint tests using the fake provider and an in-memory repository.

## Phase 6 - Evaluation
- Added `npm run eval` (SPEC §10): runs the samples one at a time through `processInvoice` (the API's code path), stores each result unless `--no-persist`, and scores them against `expected.json`.
- Scoring follows SPEC §10.3; a failed extraction counts as wrong on every field. The rejection cause is checked by code, not wording.
- The report prints overall results, accuracy per field with each wrong value, accepted/rejected/failed counts, and per-invoice tokens and cost with totals, mean and prompt-cache usage.
- Setup problems (missing or inconsistent samples, no API key, no database) stop the run with exit code 1.
- Added scoring and runner tests; the runner test drives the 10 samples through the real pipeline with the fake provider.

## Phase 7 - Docker
- Added a multi-stage `Dockerfile` (SPEC §15): builds TypeScript, then a slim Node 22 runtime image running as the non-root `node` user.
- `docker-compose.yml` now runs the `app` and `db` services. The app waits for a healthy database, runs migrations at startup, reads `.env` (optional) and has its own `/health` healthcheck; `DATABASE_URL` and `PORT` are set by Compose. `./samples` is mounted read-only for the eval.
- The eval runs in the container: `docker compose run --rm app npm run eval`. `npm run eval` and `npm start` now run the compiled `dist/` directly.
- Added `run.sh`: checks `.env` has an API key (without printing it), builds and starts everything, then runs the eval.
- Added `README.md` with the Docker quick start.

## run.sh test mode
- Added `./run.sh --test`: starts the app and database, checks `/health`, then runs the full test suite (including database tests against a throwaway PostgreSQL) in a container. No API key or Anthropic calls.
- Added a `test` stage to the `Dockerfile` and a `test` Compose service (profile `test`) for it. The runtime image is unchanged.
- `run.sh` prints which mode is running; the evaluation mode is unchanged.
