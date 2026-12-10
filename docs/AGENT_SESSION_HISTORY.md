# Agent session history

How this project was built with Claude Code: the prompts given to the agent, what the agent reported back, the decisions taken along the way, and where things went wrong or were corrected.

## About this record

- **Source:** the Claude Code session files for this project, in `~/.claude/projects/C--Users-DZ-LAPTOPS-vscode-projects-projects-invoice-intake-assignment-invoice-intake/`.
- **Sessions:** one conversation, all on 10 December 2026, titled "Sample dataset analysis". It was rewound twice, and each rewind produced a new session file:

  | Session file | Covers |
  |---|---|
  | `84cad426-59d5-4884-9b71-369516983cc5.jsonl` | Dataset analysis to implementation plan |
  | `9438183d-be7b-4a3b-b856-507e43603327.jsonl` | Forked from the first; adds Phases 0–3 |
  | `0cfdc00a-8f82-4732-a692-61181173dad7.jsonl` | Forked from both; the complete history up to this document |

- **Prompts** in the "Prompt" blocks are copied verbatim from the session files. The paste markers the app adds around pasted text were removed; nothing else was changed.
- **Agent responses** are condensed excerpts of the agent's final message for each step, keeping the decisions, corrections and open questions. They are not full transcripts. The raw `.jsonl` files hold the complete text.
- **Times** are UTC as recorded in the session files (local time was UTC+1).
- **Model:** Claude Opus 5.5 (`claude-opus-5-5`) in the Claude desktop app, Code tab.
- **Not included:** tool calls and their raw output (file reads, test runs, diffs), and the agent's internal reasoning. No API keys or other credentials appear in the session files.

## Timeline

| Time (UTC) | Step | Commit |
|---|---|---|
| 10:13 | Dataset analysis | — |
| 10:16 | `docs/DATASET_ANALYSIS.md` | — |
| 10:23 | `docs/SPEC.md` | — |
| 10:35 | Spec corrections (dates, `$` → USD) | — |
| 10:41 | `CLAUDE.md` | — |
| 10:42 | Implementation plan | — |
| 10:45 | Rewind 1, then plan approved and Phase 0 (scaffold) | `09ae1d9`, `189f72e` |
| 10:49 | Phase 1: core logic | `a558bbd` |
| 11:01 | Phase 2: LLM layer | `49e4589` |
| 11:12 | Phase 3: `processInvoice` | `56760bd` |
| 11:17 | Rewind 2, then Phase 4: database | `b69381f` |
| 11:30 | Phase 5: HTTP API | `5a7f774` |
| 11:36 | Phase 6: evaluation command | `7758fe3` |
| 11:41 | Phase 7: Docker | `17e3d3f` |
| 11:51 | `run.sh --test` | `3865a4c` |
| 12:24 | README rewrite | `5a1a42e` |
| 12:48 | This session history | this file |

Commit `750b4a2` ("Update README and add agent notes for clarity and documentation", which adds `docs/AGENT_NOTES.md` and `test.rest`) was made outside the agent sessions.

The paid evaluation (planned as Phase 8) has **not** been run. No real Anthropic API call was made during any of these sessions.

---

## 1. Dataset analysis (10:13)

**Prompt**

~~~text
Inspect the sample dataset in ./samples.
Do not write code or modify any files.
I want you to:

1. Identify all invoice files and their formats.
2. Read every invoice and the expected.json file.
3. Identify accepted and rejected examples.
4. Identify variations in languages, currencies, dates, number formats, and invoice layouts.
5. Identify duplicate invoices and potential edge cases.
6. Summarize what a general-purpose invoice extraction service must handle.

Return a concise dataset analysis with concrete examples from the files.
~~~

**Agent response (excerpt).** The agent read the README, the 10 invoices and `expected.json`, and checked the sums by hand. It reported:
- 7 accepted and 3 rejected invoices: 04 (total off by 100), 07 (`31/02/2026`) and 09 (no invoice number);
- 4 layout templates, English plus one French invoice;
- the currency forms (`SR`, `DA`, `US$`, a bare `$`, `€`), the date and number formats, and that there are no duplicates;
- the edge cases: `Total HT` containing "Total", commas inside descriptions, a discount line, 0% tax, float precision, and the risk of an LLM inventing a missing invoice number.

It ended with a list of what a general-purpose extraction service must handle.

At 10:15 the user ran the `/autocompact` command with the argument `not now`.

## 2. Saving the analysis (10:16)

**Prompt**

~~~text
Save your complete dataset analysis into docs/DATASET_ANALYSIS.md.

Preserve all findings, including the accepted/rejected examples, formats, edge cases, and general-purpose extraction requirements.

Do not modify any other files or write application code.
~~~

**Agent response (excerpt).** Saved the analysis to `docs/DATASET_ANALYSIS.md`. It added three things beyond the chat version:
- the README rules, restated so the document stands alone;
- a table with one row per invoice;
- a note that `expected.json` writes `1842.3` while the README asks for two decimals, so tests must compare numbers as numbers.

## 3. Specification (10:23)

**Prompt**

~~~text
Create `docs/SPEC.md` for the invoice intake service.
Use `docs/DATASET_ANALYSIS.md`, `samples/README.txt`, and `samples/expected.json` as the sources of truth.
This is an implementation specification for a general-purpose invoice extraction service, not a parser designed specifically for the ten sample invoices.
1. Objective
Build a reusable service that accepts supplier invoice text and extracts structured invoice data using an LLM.
2. Technology

* Node.js
* TypeScript
* PostgreSQL
* Docker and Docker Compose
* An LLM provider accessed through an abstraction

3. Input
An API request containing invoice text.
4. Extracted fields

* supplier_name
* invoice_number
* invoice_date (ISO YYYY-MM-DD or null)
* currency (ISO 4217 or null)
* total
* tax_amount
* line_items:
   * description
   * quantity
   * unit_price
   * amount

Missing or uncertain values must not be fabricated.
5. Extraction behavior
The service must handle different invoice layouts, languages, date formats, number formats, currency representations, and line-item structures.
It must preserve negative discount lines and distinguish suppliers from customers.
6. Validation
An invoice is accepted only when:

* Supplier name is present.
* Invoice number is present.
* Invoice date is valid.
* Currency is present.
* Total is present.
* Sum of line-item amounts plus tax equals total.

Use decimal-safe monetary arithmetic.
Rejected invoices must be persisted with their extracted values and rejection reasons.
7. Response
Return the extracted invoice fields alongside:

* status
* rejection_reason
* warnings
* processing_metadata (provider, model, token usage, estimated cost, processing duration)

Keep processing metadata optional when unavailable.
8. Persistence
Store accepted and rejected extraction results in PostgreSQL.
9. Evaluation
Provide one command that processes the ten supplied invoices, compares results with expected.json, and reports accuracy for:

* supplier_name
* invoice_number
* invoice_date
* currency
* total
* tax_amount
* line_items
* status

Also report cost per document.
10. Integration
The extraction functionality must be reusable independently of the HTTP transport layer.
Expose a clean API contract and keep the LLM provider replaceable.
11. Engineering constraints

* No supplier-specific hardcoded parsing rules.
* No fabricated invoice values.
* Separate extraction from deterministic validation.
* Handle LLM failures and malformed responses.
* Keep implementation appropriate for the three-hour assessment.

12. Acceptance criteria
The service must:

* Start with one Docker Compose command.
* Expose an invoice extraction API.
* Persist accepted and rejected results.
* Process all ten sample invoices.
* Produce the required field-level accuracy and cost report.


13. Prompt Management and Caching

* Keep system instructions and extraction schemas stable and separate from invoice-specific input.
* Place variable invoice content after the reusable prompt instructions.
* Use provider-supported prompt caching when available.
* Do not assume caching is active; verify provider support and cache usage from API responses.
* Track cached input tokens separately when reported by the provider.
* Measure and report the impact of caching on token consumption and estimated cost.
* Keep prompt templates versioned so extraction behavior is reproducible.
* Avoid unnecessary changes to stable prompt content that could invalidate provider caches.


Do not write application code or install dependencies.
Do not modify any other existing files.
~~~

**Agent response (excerpt).** Wrote `docs/SPEC.md`, covering the 13 requested sections plus architecture, configuration, Docker, a time plan and assumptions. Key design decisions:
- the LLM reads and code decides;
- dates are returned "as read, without correction", so code can reject `31/02/2026`;
- every amount is returned both as written and as a value, and is re-parsed deterministically;
- grounding checks against invented supplier names and invoice numbers;
- rejected invoices return 201; LLM failures return 502 and are stored as `failed`;
- a transport-free `processInvoice()` behind an `LlmProvider` interface;
- the sample invoices are banned from the prompt.

It flagged the default model, the price and cache figures taken from documentation, and open assumptions (zero tolerance, missing tax, bare `$`, duplicates) for review.

## 4. Spec corrections (10:35)

**Prompt**

~~~text
Review and update `docs/SPEC.md` only. Do not create or modify any source code.
Make these two corrections:

1. Date validation: Clearly distinguish between a missing invoice date and a date that was provided but is invalid.
   * If the invoice contains no date, report `MISSING_INVOICE_DATE`.
   * If a date is present but cannot be parsed into a valid calendar date, report `INVALID_INVOICE_DATE`.
   * For invoice 07, the rejection reason must be `INVALID_INVOICE_DATE`, not `MISSING_INVOICE_DATE`.
   * Preserve the original date text where possible, even when normalization fails.
2. Currency ambiguity: Keep the `$` → USD assumption for this assessment, but explicitly document it as an assumption rather than a universally reliable rule.
   * When a bare `$` symbol is interpreted as USD, include a warning in the extraction response.
   * Do not silently treat every dollar symbol as USD without documenting this assumption.

Preserve the existing architecture and all unrelated requirements. Avoid unnecessary rewrites.
After editing, summarize exactly what changed and identify any remaining ambiguities. Do not implement anything.
~~~

**Agent response (excerpt).**
- **Dates:** separated "missing" from "invalid" throughout the spec. It added an `invoice_date_raw` response field (flagged as an addition to the contract), a fixed missing → invalid → valid order, and invoice 07 named as the `INVALID_INVOICE_DATE` example.
- **Currency:** documented `$` → USD as an assumption for this assessment only. The warning `currency_assumed_usd` is triggered by the raw `$`, even when the model already answered USD, and explicit evidence in the text overrides it.

It listed eight remaining ambiguities, among them several dates on one invoice, the 1900–2100 year range, placeholder dates like `TBC`, month-and-year-only dates, and a currency code returned with no symbol in the text.

## 5. CLAUDE.md (10:41)

**Prompt**

~~~text
Read `docs/SPEC.md` and `docs/DATASET_ANALYSIS.md` carefully.
Create a root-level `CLAUDE.md` for this project.
It must define how you should operate as the coding agent throughout this assessment.
Include:

1. Project context: The objective and requirements. Treat `docs/SPEC.md` as the source of truth.
2. Architecture: Respect the modular architecture and separation of concerns defined in the specification.
3. Coding standards: TypeScript strict mode, clear naming, small focused modules, explicit types, and maintainable code.
4. Reliability: Validate inputs, handle provider failures, avoid fabricated extraction values, and use decimal-safe arithmetic.
5. Testing: Write tests for business logic, validation, provider behavior, and API endpoints. Run relevant tests after changes.
6. Database: Use migrations and keep persistence logic separate from business logic.
7. Security: Treat invoice text as untrusted input. Never expose API keys or secrets.
8. Agent behavior:
   * Inspect existing code before making changes.
   * Plan non-trivial work before implementation.
   * Do not introduce unnecessary abstractions or dependencies.
   * Do not silently change requirements or architecture.
   * Ask before making decisions that materially affect the specification.
   * Explain important trade-offs and report tests performed.
9. Scope: Prioritize the assessment's required functionality. Avoid unnecessary features.

Keep the instructions concise and practical. Do not duplicate the entire specification.
Create only `CLAUDE.md`. Do not initialize the project, install dependencies, or write application code yet.
After creating it, summarize its contents.
~~~

**Agent response (excerpt).** Created `CLAUDE.md` with:
- the order of sources of truth (sample README and `expected.json`, then the spec, then the dataset analysis);
- a module-boundary table, where breaking a boundary means asking first;
- coding standards;
- reliability rules (Zod at every boundary, no invented values, `decimal.js`);
- testing rules (offline tests; the paid eval only on request);
- database and security rules;
- a list of decisions that require asking first.

It left the Commands section as a placeholder.

## 6. Implementation plan (10:42)

**Prompt**

~~~text
Read `CLAUDE.md`, `docs/SPEC.md`, `docs/DATASET_ANALYSIS.md`, and the sample README and expected results.
Prepare an implementation plan for this assessment.
I want:

1. A proposed project directory structure.
2. The implementation phases in dependency order.
3. The main modules and their responsibilities.
4. The tests required for each phase.
5. Any technical decisions or ambiguities that need my approval.

Prioritize the required assessment functionality and the three-hour time constraint.
Do not create, modify, or initialize any files. Do not install dependencies or write code.
Present the plan for review only.
~~~

**Agent response (excerpt).** Proposed a directory structure and nine phases (0 scaffold … 7 Docker, 8 one paid evaluation run) at about three hours in total, with the modules each phase builds and the tests for each. It asked for approval on:

| # | Decision | Recommendation |
|---|---|---|
| D1 | Model | `claude-opus-5-5` |
| D2 | Paid eval runs | One run in Phase 8, plus at most one re-run |
| D3 | Effort | `medium` |
| D4 | Refusal fallback | None; a refusal is `LLM_FAILED` |
| D5 | Database tests | Against the Compose PostgreSQL when `TEST_DATABASE_URL` is set |
| D6 | Response additions | Keep `invoice_date_raw` and `rejection_reasons[]` |
| D7 | Git | `git init` and a commit per phase |

### Rewind 1

The user then sent:

~~~text
Change decisions
~~~

They interrupted it within three seconds, before the agent replied, and rewound the conversation to the plan. That branch is preserved in `84cad426-….jsonl`. Eleven seconds later the plan was approved with adjustments (next section).

## 7. Plan approval and Phase 0: scaffold (10:45)

**Prompt**

~~~text
The implementation plan is approved with these adjustments:

1. Defer the repair attempt until the core implementation is complete.
2. Keep grounding checks lightweight. No sophisticated grounding engine.
3. No A/B testing or cache comparisons. Keep normal usage and cost reporting, including cache usage metadata when available.
4. Initialize Git and create meaningful commits after each completed phase.

For D1-D7, use the recommendations in the plan.

Start with Phase 0 only:
- Initialize Git.
- Create the project scaffold.
- Configure TypeScript strict mode, package scripts, Vitest and environment configuration.
- Create `.env.example` and `.gitignore`.
- Fill in the Commands section of `CLAUDE.md`.

Do not implement application logic yet.

Run the relevant checks, summarize the files created and commands verified, and stop for review before Phase 1.
~~~

**Agent response (excerpt).**
- Initialized Git with two commits: `09ae1d9` (samples, dataset analysis, spec) and `189f72e` (scaffold).
- Strict TypeScript, Vitest, a Zod-validated `src/config.ts` whose errors never include values, `.env.example`, `.gitignore`, and `.gitattributes` (LF line endings), and the CLAUDE.md Commands section filled in.
- Checks: typecheck clean, 20 tests, build OK.
- Flagged: npm installed TypeScript 7 and Vitest 5; `LLM_PROVIDER` accepts `fake` for tests; scripts for later phases deferred.

## 8. Phase 1: core logic (10:49)

**Prompt**

~~~text
Start Phase 1
~~~

**Agent response (excerpt).** Built `schema`, `types`, the money, date and currency normalizers, `grounding`, `consistency`, `validate`, `pricing` and the draft pipeline. 147 tests pass, committed as `a558bbd`.
- **Corrections during the phase:** tidied an awkward conditional in a money test; removed a redundant sort from the validator.
- **Departures it flagged for review:**
  - when the written amount and the model's value differ only in sign, the model's value wins, so a discount keeps its minus sign (contrary to §6.5's wording);
  - two extra warning codes, `unparseable_value` and `currency_unrecognized`;
  - the `$` rule also applies when a dollar code comes back with no symbol;
  - `SR` and `DA` added to the symbol map;
  - the Haiku cache prices are estimates.

## 9. Phase 2: LLM layer (11:01)

**Prompt**

~~~text
Phase 1 is approved. Proceed with Phase 2 only.
Implement:

1. The LlmProvider interface.
2. The fake provider for offline testing.
3. The Anthropic adapter.
4. Prompt v1 and its loader.

Keep the implementation minimal and follow the existing specification.
Important constraints:

* Use the existing Zod schema as the source of truth.
* Implement structured output and prompt caching as specified.
* Map provider usage and errors into the existing types.
* No agent orchestration, retries, repair attempts or unnecessary abstractions.
* Mock the SDK in tests. Tests must not require an API key or make paid requests.
* Do not add dependencies unless absolutely necessary and ask first.

Run tests, typecheck and build. Commit Phase 2 and stop.
Do not start orchestration, database or HTTP implementation.
~~~

**Agent response (excerpt).** Built the `LlmProvider` interface, the fake provider, the Anthropic adapter (structured output, cache marker on the system prompt, usage, stop-reason and error mapping), prompt `extraction.v1` and its loader. 187 tests pass with the SDK mocked, committed as `49e4589`.
- **Corrections during the phase:**
  - Zod adds `minimum`/`maximum` to integers, which the structured-output API rejects, so the adapter strips them;
  - `tsc` doesn't copy the `.md` prompt, so the build now copies it;
  - the prompt-hash test failed on its intended placeholder until the real hash was pinned.
- **Flagged:**
  - the schema is sent as a request parameter, not as text placed "first" as §13.1 describes;
  - an untracked `CHANGELOG.md` had appeared that the agent hadn't created. It left it uncommitted and asked about it.

## 10. Phase 3: `processInvoice` (11:12)

**Prompt**

~~~text
Phase 2 is approved. Proceed with Phase 3 only.
Implement `processInvoice`, connecting the existing core logic and LLM provider.
Required flow:

1. Receive invoice text.
2. Validate the input.
3. Load the versioned prompt.
4. Call the configured LLM provider.
5. Validate the LLM response against the existing Zod schema.
6. Normalize and ground the extracted values.
7. Apply deterministic invoice validation.
8. Calculate processing metadata and cost.
9. Return the final structured result.

Constraints:

* Follow the existing specification and architecture.
* Do not implement repair attempts or additional retries.
* Do not add features beyond the assessment requirements.
* Keep orchestration separate from HTTP and database code.
* Use the fake provider for automated tests.
* Handle refusal, malformed output and provider failures explicitly.
* Keep all tests offline and free of API keys.

Run tests, typecheck and build. Update CHANGELOG.md and commit Phase 3.
Stop afterward. Do not start database or HTTP implementation.
~~~

**Agent response (excerpt).** Implemented the nine-step flow. Refusals, output cut off at the token limit, non-JSON or off-schema output, and provider errors are returned as `failed` outcomes with a code and reason, never thrown. Usage and cost are kept whenever a reply arrived. 212 tests pass, committed as `56760bd` together with the changelog, where the agent filled in the user's Phase 2 placeholder and added Phase 3. It proposed saving results as a step outside `processInvoice` rather than injecting the repository.

### Rewind 2

The first version of the Phase 4 prompt was sent at 11:17:

~~~text
Phase 3 is approved. Proceed with Phase 4 only.
Implement:

1. PostgreSQL migration for the invoice extraction table.
2. A minimal migration runner.
3. The PostgreSQL repository with `save` and `findById`.

Requirements:

* Store accepted, rejected and failed outcomes.
* Preserve invoice fields, line items, rejection reasons, warnings and processing metadata.
* Store monetary values without floating-point precision loss.
* Store the audit information defined in the specification.
* Use parameterized SQL.
* Keep database code isolated in `src/db/`.
* Make migrations safe to run more than once.
* Do not add an ORM or migration framework.
* Test against PostgreSQL when `TEST_DATABASE_URL` is available.
* Keep unit tests independent of a live database.

Do not implement HTTP, Docker or evaluation functionality yet.
Run tests, typecheck and build. Update CHANGELOG.md, commit Phase 4 and stop for review.
~~~

After about a minute of the agent working, with no reply yet, the user interrupted and rewound. That branch is preserved in `9438183d-….jsonl`. The prompt was re-sent at 11:19 with stricter requirements: PostgreSQL in Docker only, and no locally installed server.

## 11. Phase 4: database (11:19)

**Prompt**

~~~text
Phase 3 is approved. Proceed with Phase 4 only.

Implement:
1. PostgreSQL migration for the invoice extraction table.
2. A minimal migration runner.
3. The PostgreSQL repository with `save` and `findById`.

### Database environment
- PostgreSQL must run in Docker, using the official PostgreSQL image.
- Do not require PostgreSQL to be installed locally.
- Use Docker Compose for the database integration-test environment if needed.
- Configure connections through `DATABASE_URL` and `TEST_DATABASE_URL`.
- Do not introduce an ORM or migration framework.

### Implementation requirements
- Store accepted, rejected and failed outcomes.
- Preserve invoice fields, line items, rejection reasons, warnings and processing metadata.
- Store monetary values without floating-point precision loss.
- Store the audit information defined in the specification.
- Use parameterized SQL.
- Keep database code isolated in `src/db/`.
- Make migrations safe to run more than once.
- Keep database integration tests independent of a locally installed PostgreSQL server.

### Scope restrictions
- Do not implement HTTP, evaluation or application Docker deployment yet.
- Do not add unnecessary abstractions or dependencies.
- Keep the implementation aligned with `SPEC.md` and `CLAUDE.md`.

### Completion
- Run unit tests and database integration tests against containerized PostgreSQL.
- Run `npm run typecheck`, `npm test` and `npm run build`.
- Update `CHANGELOG.md`.
- Commit Phase 4.
- Report the files created, tests performed, commit hash and any unresolved issues.

Stop after Phase 4. Do not start Phase 5.
~~~

**Agent response (excerpt).**
- **Setup issues:**
  - Docker Desktop wasn't running, so the agent started it;
  - the rewind had left `pg` entries in `package-lock.json`, so the agent reset the file and reinstalled cleanly.
- **Built:**
  - migration `001_init.sql` (§9.1 table, `numeric` money, jsonb line items, audit columns, indexes, a check that failed rows carry an error);
  - a migration runner with an advisory lock;
  - `PgInvoiceRepository` with `save` and `findById`;
  - a Compose `db` service and a throwaway in-memory `test-db`.
- **Corrections:** two mistakes in its own test helpers (a `null` where the schema expects `{raw, value}`, and a wrong expectation about the raw reply stored for failed rows).
- **Results:** 19 integration tests passed against containerized PostgreSQL; 218 unit tests passed. Committed as `b69381f`.
- **Open issues it reported:**
  - money passes through JS numbers between core and storage, exact only up to 15 significant digits;
  - columns beyond the §9.1 list;
  - `.env.test` committed;
  - `list` and `findDuplicates` not built.

The context was compacted (summarized) automatically at 11:21, during this phase. The session file still holds the full messages from before that point.

## 12. Phase 5: HTTP API (11:30)

**Prompt**

~~~text
Implement Phase 5: HTTP API using Express with Node.js and TypeScript.
Follow SPEC.md and CLAUDE.md. Keep it simple.

* Add a health endpoint.
* Add an endpoint to submit invoice text and return the processing result.
* Add an endpoint to retrieve an invoice by ID.
* Connect the API to the existing invoice processing and database code.
* Run database migrations when the application starts.
* Add basic endpoint tests.

Don't add authentication, extra endpoints, or unnecessary features.
Run the tests, typecheck, and build. Update CHANGELOG.md, commit the changes, and report what you implemented. Stop for review.
~~~

**Agent question and user answer.** The prompt asked for Express, while `SPEC.md` and `CLAUDE.md` specify Fastify. Before writing any code, the agent asked:

~~~text
Phase 5 framework conflict: your message says Express, but SPEC.md (§3) and CLAUDE.md list Fastify as the stack. Neither is installed yet. Which should I use for the HTTP API?

- Fastify (Recommended): Matches SPEC.md and CLAUDE.md, so no doc changes. Built-in body-size limit (413) and app.inject() for endpoint tests with no extra test dependency.
- Express: As your message says. I'd update SPEC.md §3 and CLAUDE.md to say Express. Tests would start the server on a random port and use Node's built-in fetch, so no supertest.
~~~

The recorded answer:

~~~text
Answer: "Fastify (Recommended)"
~~~

**Agent response (excerpt).** Built the Fastify app with `GET /health`, `POST /v1/invoices/extractions` (JSON or `text/plain`, 256 KB limit) and `GET /v1/invoices/extractions/:id`, plus error mapping (400, 413, 404, 502, 503, 500), request ids, and `src/server.ts` running migrations at startup.
- 23 endpoint tests passed.
- Smoke test: the built server against containerized PostgreSQL with no key. Health 200; POST 503 and stored as `failed`; the invoice text not found in the logs.
- Committed as `5a7f774`.
- **Flagged:**
  - `NOT_FOUND` isn't in the spec's error table;
  - 502/503 responses don't return the stored id;
  - no list endpoint and no duplicate warning;
  - the server refuses `LLM_PROVIDER=fake`.

## 13. Phase 6: evaluation command (11:36)

**Prompt**

~~~text
Implement Phase 6: evaluation command.
Follow SPEC.md and CLAUDE.md. Keep it simple.
Create a command that runs the 10 sample invoices in `samples/`, compares the extracted results against `expected.json`, and prints:

* Overall results.
* Accuracy for each field.
* Accepted and rejected invoice counts.
* Cost per invoice and total estimated cost.

Use the existing processing pipeline and database where required by the spec. Don't duplicate extraction or validation logic.
Keep the output easy to read. Don't add dashboards, reports, or unnecessary features.
Run the tests, typecheck, and build. Update CHANGELOG.md, commit the changes, and report the results. Stop for review.
~~~

**Agent response (excerpt).** Built `score.ts` (§10.3 rules), `run.ts` (sequential runs through `processInvoice`, optional storage), `report.ts` and the CLI (`--samples`, `--no-persist`).
- An offline test drove all 10 samples through the real pipeline with a fake provider returning perfect drafts: 10/10 on every field, 7 accepted and 3 rejected. The agent stated that this checks the scoring and reporting, not model accuracy.
- **Correction:** one test assertion assumed the wrong column padding.
- Committed as `7758fe3`. **The paid evaluation was not run.**
- **Departures it flagged:**
  - no JSON report file, following "Don't add … reports", although §10.2 asks for one;
  - no `--no-cache` option, following the earlier "no A/B" adjustment;
  - `DATABASE_URL` is required even with `--no-persist`.

## 14. Phase 7: Docker (11:41)

**Prompt**

~~~text
Implement Phase 7: Dockerize the application.
Follow SPEC.md and CLAUDE.md. Keep it simple.

* Add a Dockerfile for the Node.js application.
* Update docker-compose.yml to run both the application and PostgreSQL.
* Make sure the application waits for the database to be healthy before starting.
* Make sure migrations run automatically.
* Configure the environment variables properly.
* Make the evaluation command runnable inside the application container.
* Add a simple `run.sh` script that builds and starts the containers and runs the evaluation with one command.

The goal is that someone can clone the repository, configure their API key, and run the assessment without installing Node.js or PostgreSQL locally. Docker and Docker Compose should be enough.
Don't add unnecessary services or complexity.
Test the workflow, update the documentation and CHANGELOG.md, commit the changes, and stop for review.
~~~

**Agent response (excerpt).** Added:
- a multi-stage `Dockerfile` with a non-root runtime image;
- Compose `app` and `db` services (healthy-database dependency, startup migrations, optional `.env`, `/health` healthcheck, samples mounted read-only);
- `run.sh` (checks that a key is present without printing it, builds, starts, runs the eval);
- a new `README.md`.

`npm run eval` and `npm start` were changed to run the compiled output directly, because the runtime image has no TypeScript.

- **Tested in Docker without a key:** startup, health, a POST returning 503 and stored as `failed`, the eval exiting with code 1 and no API call, and the `run.sh` guards.
- **Corrections:** silenced an npm update notice; one check had hidden the exit code behind `tail` and was re-run properly.
- Committed as `17e3d3f`.
- **Flagged:** the placeholder key in `.env.example` would be sent to Anthropic if copied unchanged. The user later changed it to an empty value; that edit was included in the next commit.

## 15. `run.sh --test` (11:51)

**Prompt**

~~~text
Make a small improvement to `run.sh`.
I want to be able to test the project without an Anthropic API key.

* Keep the existing real evaluation workflow when an API key is available.
* Add a `--test` mode that starts the Docker services and runs the automated tests without calling the Anthropic API.
* The test mode must work with no API key.
* Print a clear message explaining which mode is running.

Keep the changes minimal. Update README.md, run the tests, and commit. Don't change the application architecture.
~~~

**Agent response (excerpt).** Added a `test` stage to the `Dockerfile` and a `test` Compose service under a profile. `./run.sh --test` starts the app and database, checks health, then runs the full suite in a container against a throwaway PostgreSQL.
- Result: 276 tests passed in Docker with no `.env` and no key, including the database tests that are skipped locally.
- Both modes print which mode is running.
- Committed as `3865a4c`. The agent noted that the commit also contained the user's `.env.example` change and offered to split it out.

## 16. README rewrite (12:24)

**Prompt**

~~~text
Please review the project and rewrite the README.md as a proper guide for someone who discovers and clones this repository.
I want a detailed but easy-to-follow README that explains:

1. Project overview: What the service does and how the invoice processing flow works.
2. Technology stack: Explain the technologies used and what each one is responsible for (TypeScript, Node.js, Fastify, PostgreSQL, Docker Compose, Anthropic API, Zod, Vitest, etc.).
3. Prerequisites: What needs to be installed before running the project.
4. Configuration: Explain the `.env` file, required variables, and how to configure the Anthropic API key.
5. Getting started: Step-by-step instructions to clone, configure, and start the project.
6. Running and testing: Clearly explain the difference between `./run.sh --test` and `./run.sh`. Explain which one requires an API key and what each one actually does.
7. Seeing real extraction results: Show exactly how to submit an invoice, what response to expect, how to obtain its ID, and how to retrieve it. Include examples using the VS Code REST Client and curl.
8. PostgreSQL: Explain how to access the database through Docker, list tables, inspect their structure, and query accepted, rejected, and failed records. Use the actual table and column names from the code.
9. API reference: Document the implemented endpoints, request formats, response statuses, and examples.
10. Project structure: Explain the important folders and files.
11. Evaluation: Explain how the 10 sample invoices are evaluated, how accuracy and cost are reported, and what requires a real API key.
12. Limitations: Document what is currently implemented and what is intentionally left out.

Important:

* Read the actual source code and existing documentation before writing. Do not invent commands, endpoints, environment variables, database tables, or behavior.
* Make the instructions work for someone starting from a fresh clone.
* Explain common errors, especially what happens when the Anthropic API key is missing or invalid.
* Make it clear that automated tests using the fake provider do not demonstrate real AI extraction accuracy.
* Keep the language natural and professional, like documentation written by an engineer for other developers.
* Don't modify application code or introduce new features.
* Don't overcomplicate the README or repeat the same information unnecessarily.

After updating it, verify every command and example against the actual project. Report what you changed and flag anything you could not verify.
~~~

**Agent response (excerpt).** Rewrote the README from the source code: flow, stack, configuration, both `run.sh` modes, curl and REST Client examples, PostgreSQL queries, API reference, evaluation, structure, troubleshooting and limitations.
- The example response shape was generated through the real app and repository with a scripted model; its token and cost figures were labelled illustrative.
- **Verified in Docker:** every API status code, all the SQL queries, the `.env` recreate behavior, and the eval argument passing.
- **Not verified:** anything needing a real key, the REST Client syntax in VS Code, and platform-specific Docker error wording.
- Committed as `5a1a42e`, leaving the user's untracked files out.

## 17. Session history (12:48)

**Prompt**

~~~text
I need to prepare the agent session history for the invoice-intake assessment submission.
Please inspect the available Claude Code session history for this project and help me create a readable record of how the project was built.
I want you to:

1. Identify the relevant sessions used to build this project.
2. Extract the actual prompts I gave you, including the instructions for each implementation phase.
3. Include relevant agent responses and corrections where they help explain the development process.
4. Organize the history chronologically, from the initial specification through the final implementation.
5. Save the result as `docs/AGENT_SESSION_HISTORY.md`.

Important:

* Use the actual available conversation history. Do not reconstruct, invent, or fabricate prompts or conversations.
* Preserve my original prompts as accurately as possible.
* Do not include API keys, credentials, passwords, or other secrets.
* If some sessions or messages are unavailable, clearly tell me which ones are missing.
* Do not modify application code or other project files.
* If you cannot access the session history directly, explain exactly how I can retrieve it.

Before creating the file, tell me which sessions you found and whether you can access their complete contents.
~~~

**Agent response (excerpt).** Found the three session files, explained that they are one conversation rewound twice, confirmed that the current file holds the complete history and that only the two interrupted messages and the abandoned Phase 4 start exist elsewhere, and asked for confirmation before writing.

**Prompt**

~~~text
Yes, go ahead and create `docs/AGENT_SESSION_HISTORY.md` following that structure.

Keep my prompts verbatim and include the relevant agent responses, decisions, corrections, and implementation milestones.

Keep it factual and transparent. Don't rewrite the history to make the process look better than it was.

Mention the two rewinds briefly so the history is clear, but don't let that dominate the document.

Do not modify any application code or other documentation files. Once finished, tell me what you included and confirm that only this file was created.
~~~

The result is this document.

---

## What remains open

- **The paid evaluation (Phase 8) has not been run**, so there is no measured accuracy or cost for the real model. All test results use the fake provider.
- **Deferred or left out:** the repair attempt for malformed output (§11.2), the list endpoint and duplicate detection (§7.1, §8.4), the JSON evaluation report and `--no-cache` (§10.1–10.2).
- **Departures from the spec flagged during the build and not revisited:** the discount sign rule (§6.5), the extra warning codes, schema placement (§13.1), the `NOT_FOUND` error code, and money passed as JS numbers between core and storage.
