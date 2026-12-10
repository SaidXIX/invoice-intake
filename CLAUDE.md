# CLAUDE.md

Instructions for the coding agent working on this repository during the assessment.

## 1. Project context

An invoice intake service: it takes supplier invoice text, extracts structured data with an LLM, validates it with deterministic code, stores accepted and rejected results in PostgreSQL, and reports accuracy and cost on the sample set.

**Sources of truth, in order:**
1. `samples/README.txt` and `samples/expected.json`: the rules and expected outputs.
2. `docs/SPEC.md`: the implementation specification. Follow it; cite its section numbers (for example "§8.1") in plans and summaries.
3. `docs/DATASET_ANALYSIS.md`: what the inputs look like and which edge cases matter.

Read the relevant spec sections before working on an area. Do not restate the spec in code comments or new docs; refer to it.

Stack: Node.js 22, TypeScript (strict), Fastify, Zod, `decimal.js`, `pg`, Vitest, Docker Compose. LLM: `@anthropic-ai/sdk` behind the provider interface. Do not add other runtime dependencies without asking.

## 2. Architecture (SPEC §3, §11)

Keep these boundaries. Breaking one is a requirement change: ask first.

| Module | Owns | Must not |
|---|---|---|
| `src/core/` | `processInvoice`, schemas, normalization, grounding, validation, pricing | Import Fastify, `pg` or any provider SDK |
| `src/llm/` | `LlmProvider` interface, `anthropic` adapter, `fake` adapter (tests only) | Compute cost, validate business rules |
| `src/db/` | Migrations, `InvoiceRepository` | Contain business rules |
| `src/http/` | Request parsing, error mapping, routes | Contain extraction or validation logic |
| `src/eval/` | Eval command, scoring | Duplicate the `processInvoice` path |
| `src/prompts/` | Versioned prompt templates | Be edited in place once released (§13.2) |

- The LLM reads; code decides. Status, dates, currency codes and sums are computed deterministically, never taken on trust from the LLM.
- `core/` gets its provider and repository by dependency injection.
- Validation (`core/validate.ts`) is a pure function: no I/O, no clock, no LLM.

## 3. Coding standards

- TypeScript `strict: true`. No `any`; use `unknown` and narrow with Zod at boundaries.
- Explicit types on exported functions and public data shapes. Derive types from Zod schemas (`z.infer`) instead of writing them twice.
- Small, focused modules with one job each. Clear names that say what a thing is (`normalizeInvoiceDate`, not `handleDate`).
- Return results or throw typed errors from `core/errors.ts`; never throw strings.
- No dead code, commented-out code or speculative options. Comments explain *why*, not *what*.
- Keep formatting consistent (Prettier defaults if configured).

## 4. Reliability

- **Validate all input** at the edge (HTTP body, env config, CLI args) with Zod. Validate the LLM's output with Zod before using it.
- **Never fabricate values.** Every extracted field can be `null`. Do not derive a missing value (no total from lines, no tax from a rate, no date "correction"). Keep rejected values as written (§8.3).
- **Dates:** missing vs invalid are different outcomes (§6.4, §8.1). Keep `invoice_date_raw`.
- **Currency:** a bare `$` → USD is a documented assumption and always adds `currency_assumed_usd` (§6.4).
- **Money:** `decimal.js` for every amount and sum; `numeric` in PostgreSQL. Never use JavaScript `number` arithmetic on money. Round half-up to 2 places only for output and comparison.
- **Provider failures:** follow §11.2: SDK retries, one repair attempt for malformed output, refusals and `max_tokens` handled, failures stored as `failed`. Check `stop_reason` before reading content.
- **No supplier-specific logic.** No branches, regexes or prompt examples keyed on sample suppliers, file names or invoice-number formats. The sample invoices must never appear in the prompt.

## 5. Testing

- Vitest. Tests must pass with **no network and no API key** (use the `fake` provider).
- Write tests alongside each change for:
  - business logic: normalization (dates, money, currency), grounding, pricing;
  - validation: each rejection code, combinations, discounts, `null` tax, decimal exactness;
  - provider behavior: success, malformed then repaired, malformed twice, refusal, timeout, mapped through `processInvoice`;
  - API endpoints: success (accepted and rejected), 400/413, LLM failure → 502, `GET` by id;
  - eval scoring rules (§10.3).
- After each change, run the tests for the affected area (`npm test -- <path>`), and the full suite plus `tsc --noEmit` before reporting a task done.
- Report what was run and the result. If something was not tested (for example the real LLM call or Docker), say so.
- The real-LLM eval (`npm run eval`) costs money: run it only when asked.

## 6. Database

- Schema changes go in a new numbered SQL migration in `src/db/migrations/`. Never edit an applied migration.
- Migrations run at startup and are idempotent (§9.2).
- All SQL lives in `src/db/`. Use parameterized queries only.
- Store accepted, rejected and failed results (§9.1).

## 7. Security

- Invoice text is **untrusted**: delimit it in the prompt, tell the model it is data, and never let its content change behavior beyond the validated draft.
- Never log invoice text by default; never log prompts with invoice content at `info` level.
- Secrets come only from environment variables (`.env`, git-ignored). Never hard-code, print, log, commit or echo an API key. Keep `.env.example` with placeholders only.
- Do not send invoice data or secrets to any service other than the configured LLM provider.

## 8. How to work

- **Inspect before changing.** Read the existing code and the relevant spec sections first; reuse what exists.
- **Plan non-trivial work** (more than one module, or anything touching the contract, schema or prompt) as a short plan before writing code.
- **Keep it simple.** No new abstractions, layers, packages or config options unless the spec needs them or a concrete problem does.
- **Do not silently change requirements or architecture.** If the spec is wrong, unclear or in conflict with the samples, stop and say so.
- **Ask before** decisions that materially affect the spec: API contract, DB schema beyond the spec, validation rules, new dependencies, prompt changes that need a new version, model or provider choice, anything that spends API money.
- **Explain important trade-offs** briefly when you make a choice the spec leaves open.
- **When done,** summarize what changed (with spec references), the tests run and their results, and any open issues.

## 9. Scope

Build in the priority order of SPEC §16: *Must* items first, then *Should*, then *Could* if time remains.

Required for completion (SPEC §17):
- `docker compose up --build` starts DB and API.
- `POST /v1/invoices/extractions` and `GET /v1/invoices/extractions/:id` work as specified.
- Accepted, rejected and failed results are stored.
- `npm run eval` processes all ten samples and prints field accuracy, cost per document and caching impact.

Out of scope unless asked: auth, PDF/OCR, queues, UI, multi-tenancy, currency conversion, extra endpoints or features beyond the spec.

## Commands

Node.js 22+. Copy `.env.example` to `.env` before running anything that needs config.

| Task | Command | Notes |
|---|---|---|
| Install | `npm install` | |
| Typecheck | `npm run typecheck` | `tsc --noEmit` over `src/` and `tests/` |
| All tests | `npm test` | Vitest, no network or API key needed |
| Tests for one area | `npm test -- tests/<path>` | Run after each change |
| Watch tests | `npm run test:watch` | |
| Typecheck + tests | `npm run check` | Run before reporting a task done |
| Build | `npm run build` | Compiles `src/` to `dist/`, copies prompts and migrations |
| Start everything | `docker compose up --build -d --wait app` | App + PostgreSQL in Docker; API on port 3000 |
| Eval in Docker (paid; ask first) | `docker compose run --rm app npm run eval` | |
| Build, start and eval (paid; ask first) | `./run.sh` | Checks `.env` has a key first |
| Build, start and test in Docker | `./run.sh --test` | No API key; full suite incl. DB tests |
| Start dev database | `docker compose up -d db` | PostgreSQL in Docker; matches `DATABASE_URL` in `.env.example` |
| Run migrations | `npm run migrate` | Builds, then applies pending migrations to `DATABASE_URL` |
| Start test database | `npm run db:test:up` | Throwaway PostgreSQL in Docker on port 5433 |
| DB integration tests | `npm run test:db` | Uses `TEST_DATABASE_URL` from `.env.test`; drops and recreates the schema |
| Stop test database | `npm run db:test:down` | |
| Dev server | `npm run dev` | Builds, then starts with `.env`; runs migrations at startup |
| Start built server | `npm start` | Runs `dist/server.js` (build first); reads `.env` if present |
| Eval (paid; ask first) | `npm run eval` | Runs `dist/` (build first); real LLM calls on the 10 samples; `-- --no-persist` skips storage, `-- --samples <dir>` |

Git: commit after each completed phase, with a message naming the phase.
