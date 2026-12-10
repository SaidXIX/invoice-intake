# Invoice intake

An HTTP service that turns supplier invoice text into structured data. An LLM (Anthropic Claude) reads the invoice. Deterministic code then normalizes the values, checks them against the source text and decides whether the invoice is accepted or rejected. Every result is stored in PostgreSQL, including failed extractions. An evaluation command measures field accuracy and cost on the 10 sample invoices in `samples/`.

- Specification: [docs/SPEC.md](docs/SPEC.md). Section numbers such as §7 below refer to it.
- Dataset notes: [docs/DATASET_ANALYSIS.md](docs/DATASET_ANALYSIS.md)
- Change history by phase: [CHANGELOG.md](CHANGELOG.md)

## Contents

1. [How it works](#how-it-works)
2. [Technology stack](#technology-stack)
3. [Prerequisites](#prerequisites)
4. [Configuration](#configuration)
5. [Getting started](#getting-started)
6. [Running and testing: `./run.sh --test` vs `./run.sh`](#running-and-testing-runsh---test-vs-runsh)
7. [Seeing real extraction results](#seeing-real-extraction-results)
8. [Inspecting PostgreSQL](#inspecting-postgresql)
9. [API reference](#api-reference)
10. [Evaluation](#evaluation)
11. [Project structure](#project-structure)
12. [Troubleshooting](#troubleshooting)
13. [Limitations](#limitations)
14. [Local development without Docker](#local-development-without-docker)

## How it works

The rule is that the LLM reads and the code decides. The model only reports what it sees on the invoice. Dates, currency codes, sums and the accept/reject decision are computed by code.

For each invoice (`POST /v1/invoices/extractions`, or one sample during the evaluation):

1. **Input check.** The text must be 1–100,000 characters and not only whitespace. A UTF-8 BOM is removed and line endings become `\n`.
2. **Prompt.** The versioned prompt (`src/prompts/extraction.v1.md`) and a JSON schema built from the Zod draft schema are sent as the system prompt, marked for prompt caching. The invoice goes into the user message, inside `<invoice>` tags, and is treated as data, not instructions.
3. **One LLM call.** The model returns structured JSON. Each value is reported as written on the invoice (`raw`) together with the model's reading of it. The SDK retries network errors, 429 and 5xx responses twice.
4. **Schema check.** A reply that was refused, cut off at the token limit, not JSON, or not matching the schema is a failed extraction.
5. **Normalization** (`src/core/normalize/`):
   - Dates become ISO `YYYY-MM-DD`. An impossible date such as `31/02/2026` becomes `null`, and the original text is kept in `invoice_date_raw`.
   - Amounts are parsed as exact decimals, never floating point. Formats like `1.234,56` and `1 234,56` are handled.
   - Currency symbols map to ISO 4217 codes, for example `€` → `EUR`, `SR` → `SAR`, `DA` → `DZD`. A bare `$` is read as USD by assumption and always adds the warning `currency_assumed_usd`.
6. **Grounding.** If the supplier name or invoice number does not appear in the invoice text, it is discarded as invented, which then leads to a rejection.
7. **Validation** (`src/core/validate.ts`). An invoice is **accepted** when:
   - supplier name, invoice number, invoice date, currency and total are present;
   - the date is a real calendar date;
   - the sum of the line amounts plus the tax equals the total, exactly unless `AMOUNT_TOLERANCE` says otherwise.

   Otherwise it is **rejected**, with every reason listed. Smaller inconsistencies, such as a subtotal that doesn't match, are reported as `warnings` and never cause a rejection.
8. **Storage and response.** The result is stored with the source text, its SHA-256, the raw model output, token usage and estimated cost, and then returned.

A rejected invoice is a normal business result and returns `201`. Only provider problems are HTTP errors (`502`/`503`), and those are stored too, with `status = 'failed'`.

## Technology stack

| Technology | Role in this project |
|---|---|
| **Node.js 22** | Runtime for the API server and the evaluation command |
| **TypeScript** (strict) | All source code; compiled to `dist/` with `tsc` |
| **Fastify** | HTTP server: routing, body parsing, 256 KB body limit, structured JSON logs, request ids |
| **Zod** | Validates every boundary: environment config, HTTP request bodies, the LLM's JSON output, `expected.json`. The JSON schema sent to the model is generated from the same Zod schema. |
| **decimal.js** | Exact decimal arithmetic for all money parsing, sums and comparisons |
| **Anthropic API** (`@anthropic-ai/sdk`) | The LLM (default model `claude-opus-5-5`), with structured JSON output and prompt caching. It sits behind a small `LlmProvider` interface, so the rest of the code doesn't depend on the SDK. |
| **PostgreSQL 16** (`pg`) | Stores every result. Money columns are `numeric`; line items, warnings and errors are `jsonb`. Plain parameterized SQL and a small hand-written migration runner, with no ORM. |
| **Vitest** | Unit, HTTP, evaluation and database tests. The tests use a scripted fake provider, so they need no network and no API key. |
| **Docker / Docker Compose** | Runs the app and PostgreSQL, plus an extra test runner and throwaway test database for `./run.sh --test`. Nothing else needs to be installed. |

## Prerequisites

- **Docker** with **Docker Compose v2.24 or newer** (`docker compose version`). Docker Desktop on Windows and macOS includes both.
- **A POSIX shell** for `run.sh`: any Linux or macOS terminal, or **Git Bash** or **WSL** on Windows. Each `run.sh` step is also listed below as a plain `docker compose` command.
- **An Anthropic API key**, only for real extraction and the evaluation. The test mode needs none.
- Optional: **Node.js 22+**, only for [local development without Docker](#local-development-without-docker).

Ports **3000** (API) and **5432** (PostgreSQL) must be free on your machine. Both are bound to `127.0.0.1` only.

## Configuration

All settings are environment variables (§14), validated at startup. They live in a `.env` file in the project root. Start from the template:

```sh
cp .env.example .env
```

`.env` is git-ignored. Never commit it.

**The only value you need to set is `ANTHROPIC_API_KEY`:**

```dotenv
ANTHROPIC_API_KEY=sk-ant-...
```

Create a key in the Anthropic Console (https://console.anthropic.com). You don't need to quote the value. The app never logs or prints the key.

The other variables already have working defaults:

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | empty | Provider credential. Without it the app still starts, but extraction returns `503`. |
| `LLM_MODEL` | `claude-opus-5-5` | Model id. Cost estimates exist for `claude-opus-5-5`, `claude-sonnet-5-5` and `claude-haiku-5-5`; other models work but report no cost. |
| `LLM_EFFORT` | `medium` | Reasoning effort: `low`, `medium`, `high`, `xhigh`, `max` |
| `LLM_TIMEOUT_MS` | `60000` | Timeout per provider call |
| `LLM_MAX_OUTPUT_TOKENS` | `8000` | Output token limit |
| `LLM_CACHE` | `true` | Prompt caching on or off |
| `LLM_PROVIDER` | `anthropic` | Must be `anthropic`. The `fake` provider exists only for the automated tests; the server and the evaluation refuse to start with it. |
| `PROMPT_VERSION` | empty (newest) | Prompt template; currently only `extraction.v1` exists |
| `AMOUNT_TOLERANCE` | `0.00` | Allowed difference for "line items + tax = total", at most 2 decimals |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` |
| `PORT` | `3000` | HTTP port. Under Docker Compose it is always 3000. |
| `DATABASE_URL` | local URL | Required by the config check. Under Docker Compose it is replaced by the `db` service's address, so the value in `.env` only matters for local development. |

The `.env` file is optional when using Docker. Without it, Compose starts the app with the defaults above and no API key.

`.env.test` is committed on purpose. It holds only the connection string of the throwaway test database used by `npm run test:db`, not a secret.

## Getting started

```sh
git clone <repository-url> invoice-intake
cd invoice-intake
```

**1. Check that everything works, with no API key needed:**

```sh
./run.sh --test
```

This builds the images, starts the API and PostgreSQL, checks the API's health and runs the full test suite in a container. The first build downloads the base images and takes a few minutes.

**2. Add your API key** to use real extraction:

```sh
cp .env.example .env
# edit .env and set ANTHROPIC_API_KEY
docker compose up --build -d --wait app
```

The API is now on http://localhost:3000. Migrations run automatically when the app starts. If you changed `.env` while the app was running, recreate the container with `docker compose up -d app` to pick up the new values.

**3. Submit an invoice:** see [Seeing real extraction results](#seeing-real-extraction-results).

**4. Optionally run the paid evaluation:** `./run.sh` (see [Evaluation](#evaluation)).

**Stop everything:**

```sh
docker compose down        # keeps stored results (named volume db-data)
docker compose down -v     # also deletes the database volume
```

If `./run.sh` reports "Permission denied", run it with `sh run.sh` (or `chmod +x run.sh` once).

## Running and testing: `./run.sh --test` vs `./run.sh`

|  | `./run.sh --test` | `./run.sh` |
|---|---|---|
| Needs an API key | **No** | **Yes**, in `.env` |
| Calls the Anthropic API / costs money | No | **Yes**: 10 requests, one per sample invoice |
| What it runs | The automated test suite with a **fake** LLM provider | The **real** evaluation on the 10 samples |
| Proves | The code works: parsing, normalization, validation, HTTP, database, scoring | How accurate the real model is on the samples, and what it costs |
| Leaves running | API and database (`docker compose down` stops them) | API and database |

Both modes first build and start the `app` and `db` containers and wait until both are healthy.

**`./run.sh --test`**:
1. Checks `GET /health` inside the app container.
2. Runs `npm test` in a separate `test` container (Dockerfile `test` stage) against a throwaway in-memory PostgreSQL (`test-db`). This is the full suite of about 276 tests, including the database tests that are skipped when you run `npm test` without a database.
3. Removes the test database and exits with the tests' exit code.

The test container never receives `.env` or an API key.

**`./run.sh`**:
1. Creates `.env` from the template if it is missing, then stops so you can add your key.
2. Stops if `ANTHROPIC_API_KEY` is empty. It only checks that a value is present, not that the key is valid.
3. Runs `docker compose run --rm app npm run eval` and prints the report.

> **Important:** the automated tests replay scripted model answers. They show that the code around the model is correct. They say **nothing** about how well the real model extracts invoices. Real accuracy is only measured by `./run.sh` (or `npm run eval`) with a valid key.

The same steps by hand:

```sh
docker compose up --build -d --wait app              # start app + db
docker compose --profile test run --rm --build test  # test suite (no key)
docker compose run --rm app npm run eval             # evaluation (paid)
```

## Seeing real extraction results

This needs the app running with a valid `ANTHROPIC_API_KEY` (see [Getting started](#getting-started)). Each request makes one paid model call.

### With curl

On Windows PowerShell, type `curl.exe` instead of `curl`. In Windows PowerShell 5.1, `curl` is an alias for a different command. The `\` line continuations below are for bash; put each command on one line in PowerShell.

Submit a sample invoice as plain text:

```sh
curl -i -H "Content-Type: text/plain" \
  --data-binary @samples/invoices/invoice_01.txt \
  http://localhost:3000/v1/invoices/extractions
```

Or as JSON, which also lets you attach a source name and your own reference:

```sh
curl -H "Content-Type: application/json" \
  -d '{"text": "Acme Supplies Ltd\nInvoice no. A-100\nDate: 2026-05-04\nWidget 2 x 50.00 100.00\nVAT EUR 15.00\nTotal EUR 115.00", "source_name": "manual-test.txt", "external_id": "my-ref-1"}' \
  http://localhost:3000/v1/invoices/extractions
```

The response is `201 Created` with the stored result. **The `id` field is the id you use to retrieve it.** The response below has the real shape. The token counts, durations and costs are only an example, because they differ on every call:

```json
{
  "id": "387415d7-312c-441b-950a-c7da7c349763",
  "created_at": "2026-12-10T12:25:27.347Z",
  "status": "accepted",
  "rejection_reason": null,
  "rejection_reasons": [],
  "supplier_name": "Example Stationery Co.",
  "invoice_number": "INV-2026-0142",
  "invoice_date": "2026-10-05",
  "invoice_date_raw": "2026-10-05",
  "currency": "SAR",
  "total": 1842.3,
  "tax_amount": 240.3,
  "line_items": [
    { "description": "A4 copy paper, box of 5 reams", "quantity": 12, "unit_price": 89, "amount": 1068 },
    { "description": "Blue ballpoint pens, pack of 50", "quantity": 4, "unit_price": 37.5, "amount": 150 },
    { "description": "Desk organiser", "quantity": 6, "unit_price": 64, "amount": 384 }
  ],
  "warnings": [],
  "processing_metadata": {
    "provider": "anthropic",
    "model": "claude-opus-5-5",
    "prompt_version": "extraction.v1",
    "attempts": 1,
    "duration_ms": 3120,
    "llm_duration_ms": 3050,
    "token_usage": {
      "input_tokens": 420,
      "output_tokens": 650,
      "cache_read_input_tokens": 0,
      "cache_creation_input_tokens": 2100
    },
    "estimated_cost_usd": 0.02518,
    "cost_without_cache_usd": 0.02308
  },
  "source_name": null,
  "external_id": null
}
```

A rejected invoice also returns `201`, with `"status": "rejected"` and the reasons. For example, `samples/invoices/invoice_04.txt` is expected to give:

```json
"status": "rejected",
"rejection_reason": "Line items plus tax (4439.00) do not equal the stated total (4539.00).",
"rejection_reasons": [
  { "code": "TOTAL_MISMATCH", "message": "Line items plus tax (4439.00) do not equal the stated total (4539.00)." }
]
```

Retrieve the stored result by id:

```sh
curl http://localhost:3000/v1/invoices/extractions/387415d7-312c-441b-950a-c7da7c349763
```

Failed extractions (`502`/`503`) are stored too, but the error response doesn't include their id. Find them in the database instead (see [Inspecting PostgreSQL](#inspecting-postgresql)).

### With the VS Code REST Client

Install the [REST Client](https://marketplace.visualstudio.com/items?itemName=humao.rest-client) extension. Save the following as `requests.http` in the project root, so the sample path resolves, then click **Send Request** above each request. Send the `extract` request before the `GET`, because the `GET` reuses its `id`.

```http
@baseUrl = http://localhost:3000

### Health check
GET {{baseUrl}}/health

### Submit a sample invoice as plain text
# @name extract
POST {{baseUrl}}/v1/invoices/extractions
Content-Type: text/plain

< ./samples/invoices/invoice_01.txt

### Retrieve the result of the request above
GET {{baseUrl}}/v1/invoices/extractions/{{extract.response.body.$.id}}

### Submit invoice text as JSON
POST {{baseUrl}}/v1/invoices/extractions
Content-Type: application/json

{
  "text": "Acme Supplies Ltd\nInvoice no. A-100\nDate: 2026-05-04\nWidget 2 x 50.00 100.00\nVAT EUR 15.00\nTotal EUR 115.00",
  "source_name": "manual-test.txt",
  "external_id": "my-ref-1"
}
```

## Inspecting PostgreSQL

The database runs in the `db` container. It is called `invoice_intake`, and the user and password are both `invoice`. Open a `psql` shell inside the container, with no local PostgreSQL needed:

```sh
docker compose exec db psql -U invoice -d invoice_intake
```

Useful `psql` commands:

```text
\dt                       -- list tables: invoice_extractions, schema_migrations
\d invoice_extractions    -- columns, indexes and constraints
\x auto                   -- readable output for wide rows
\q                        -- quit
```

To run a single query without opening a shell:

```sh
docker compose exec db psql -U invoice -d invoice_intake -c "SELECT status, count(*) FROM invoice_extractions GROUP BY status;"
```

### Tables

**`schema_migrations`**: applied migrations (`version`, `applied_at`). Currently one row, `001_init`.

**`invoice_extractions`**: one row per processed invoice, whether accepted, rejected or failed (§9.1). Defined in `src/db/migrations/001_init.sql`.

| Columns | Content |
|---|---|
| `id`, `created_at`, `status` | UUID, timestamp, and `accepted`, `rejected` or `failed` |
| `rejection_reason`, `rejection_reasons` | Joined message text, and a `jsonb` array of `{code, message}` |
| `warnings` | `jsonb` array of `{code, message, field?}` |
| `supplier_name`, `invoice_number`, `invoice_date`, `invoice_date_raw`, `currency` | Extracted fields. `invoice_date` is a `date`; `invoice_date_raw` is the text as written. |
| `total`, `tax_amount` | `numeric(18,2)` |
| `line_items` | `jsonb` array; amounts are stored as decimal strings |
| `source_name`, `external_id` | Caller references from the request (samples use the file name) |
| `source_text`, `source_sha256`, `llm_draft` | Audit data: the invoice text, its hash, and the raw model output |
| `error` | `jsonb` `{code, reason, message}`. Set only on failed rows (enforced by a check constraint). |
| `provider`, `model`, `prompt_version`, `attempts`, `duration_ms`, `llm_duration_ms` | Processing metadata |
| `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` | Token usage as reported by the provider |
| `estimated_cost_usd`, `cost_without_cache_usd` | `numeric(12,6)` |

### Example queries

```sql
-- Latest results
SELECT id, created_at, status, source_name, supplier_name, invoice_number, currency, total
FROM invoice_extractions ORDER BY created_at DESC LIMIT 10;

-- Accepted invoices
SELECT id, supplier_name, invoice_number, invoice_date, currency, total, tax_amount
FROM invoice_extractions WHERE status = 'accepted';

-- Rejected invoices and why
SELECT id, source_name, invoice_date_raw, rejection_reason, rejection_reasons
FROM invoice_extractions WHERE status = 'rejected';

-- Failed extractions (provider errors, missing or invalid key, refusals, malformed output)
SELECT id, created_at, source_name, error->>'code' AS code, error->>'reason' AS reason, error->>'message' AS message
FROM invoice_extractions WHERE status = 'failed' ORDER BY created_at DESC;

-- Line items of one result, one row per line
SELECT item->>'description' AS description, item->>'quantity' AS quantity,
       item->>'unit_price' AS unit_price, item->>'amount' AS amount
FROM invoice_extractions, jsonb_array_elements(line_items) AS item
WHERE id = '<id>';

-- Warnings across all results
SELECT source_name, w->>'code' AS code, w->>'message' AS message
FROM invoice_extractions, jsonb_array_elements(warnings) AS w;

-- Token usage and cost
SELECT source_name, model, input_tokens, cache_read_input_tokens, cache_creation_input_tokens,
       output_tokens, estimated_cost_usd
FROM invoice_extractions ORDER BY created_at DESC;
```

You can also connect a GUI client from your machine to `localhost:5432`, using database `invoice_intake` and user and password `invoice`.

## API reference

Base URL: `http://localhost:3000`. Every response includes an `X-Request-Id` header. If you send your own `X-Request-Id` (up to 128 characters from `A–Z a–z 0–9 . _ : -`), it is reused; otherwise one is generated. The id also appears in error bodies and in the logs.

### `GET /health`

Checks that the server is up and the database answers.

| Status | Body |
|---|---|
| `200` | `{"status":"ok","database":"ok"}` |
| `503` | `{"status":"unavailable","database":"unavailable"}` |

### `POST /v1/invoices/extractions`

Extracts, validates and stores one invoice. The request body is limited to 256 KB, and the invoice text to 100,000 characters.

The body can be either of:
- `Content-Type: application/json` with `{"text": "...", "source_name": "...", "external_id": "..."}`. Only `text` is required; `source_name` and `external_id` are optional strings of at most 255 characters. Unknown fields are rejected.
- `Content-Type: text/plain` with the invoice text as the whole body.

| Status | Meaning |
|---|---|
| `201` | Processed and stored, either **accepted or rejected**; the body is the stored result |
| `400` `INVALID_REQUEST` | Missing or empty text, wrong types, unknown fields, malformed JSON, unsupported content type |
| `413` `PAYLOAD_TOO_LARGE` | Body over 256 KB or text over 100,000 characters |
| `502` `LLM_FAILED` | Provider error after retries, timeout, refusal, or unusable model output; stored as `failed` |
| `503` `LLM_UNAVAILABLE` | API key missing or rejected, or rate limit reached after retries; stored as `failed` |
| `500` `INTERNAL` | Unexpected error, including a failure to store the result |

Error responses have this shape:

```json
{ "error": { "code": "LLM_UNAVAILABLE", "message": "ANTHROPIC_API_KEY is not set.", "request_id": "baf73f69-1e42-4e6f-a4e8-dafd88e3bdd2" } }
```

Result fields (§5.1, §7.2):

| Field | Notes |
|---|---|
| `status` | `accepted` or `rejected` |
| `rejection_reason` | All reason messages joined with `"; "`, or `null` when accepted |
| `rejection_reasons` | `[{code, message}]`. Codes: `MISSING_SUPPLIER_NAME`, `MISSING_INVOICE_NUMBER`, `MISSING_INVOICE_DATE`, `MISSING_CURRENCY`, `MISSING_TOTAL`, `INVALID_INVOICE_DATE`, `TOTAL_MISMATCH`. A missing date and an invalid date never appear together. |
| `supplier_name`, `invoice_number`, `currency` | `currency` is an ISO 4217 code |
| `invoice_date`, `invoice_date_raw` | `YYYY-MM-DD`, or `null` when missing or invalid; the raw text as written |
| `total`, `tax_amount`, `line_items[]` | JSON numbers rounded to 2 places. Each line has `description`, `quantity`, `unit_price` and `amount`; a discount is a line with a negative amount. On a rejected invoice the values are kept as written. |
| `warnings[]` | `{code, message, field?}`. They never cause a rejection. Codes: `value_mismatch`, `unparseable_value`, `ungrounded_value`, `supplier_equals_customer`, `line_arithmetic_mismatch`, `subtotal_mismatch`, `tax_rate_mismatch`, `tax_not_stated`, `no_line_items`, `date_order_ambiguous`, `date_without_source_text`, `currency_assumed_usd`, `currency_unrecognized`, `extraction_note` |
| `processing_metadata` | Provider, model, prompt version, durations, token usage, estimated cost. Values the provider did not report are left out. |
| `id`, `created_at`, `source_name`, `external_id` | Storage identity and your references |

### `GET /v1/invoices/extractions/:id`

Returns a stored result. Accepted and rejected rows have the shape above. Failed rows look like this:

```json
{
  "id": "1adb748c-dabc-416e-9df1-6a691ee00540",
  "created_at": "2026-12-10T11:33:42.533Z",
  "status": "failed",
  "error": { "code": "LLM_UNAVAILABLE", "reason": "not_configured", "message": "ANTHROPIC_API_KEY is not set." },
  "processing_metadata": { "provider": "anthropic", "prompt_version": "extraction.v1", "attempts": 1, "duration_ms": 15 },
  "source_name": "smoke.txt",
  "external_id": null
}
```

| Status | Meaning |
|---|---|
| `200` | Found |
| `404` `NOT_FOUND` | No result with this id (also returned for an id that isn't a UUID) |

## Evaluation

The evaluation (§10) runs the 10 sample invoices through exactly the same `processInvoice` code as the API and compares the results with `samples/expected.json`. It **needs a valid API key and costs money**: 10 model calls, one per invoice. The report prints the estimated cost.

```sh
./run.sh                                                   # build, start, then evaluate
docker compose run --rm app npm run eval                   # evaluate only (app image already built)
docker compose run --rm app npm run eval -- --no-persist   # don't store the results
```

What it does:

1. Reads `expected.json` and `samples/invoices/*.txt`, and stops if a file has no expected entry or the other way round.
2. Processes the invoices **one at a time**, so the first request writes the prompt cache and the following ones can read from it. Each result is stored in `invoice_extractions` with the file name as `source_name`, unless you pass `--no-persist`.
3. Scores each invoice per field (§10.3):

   | Field | Correct when |
   |---|---|
   | `supplier_name` | Equal after trimming and collapsing whitespace; case matters |
   | `invoice_number` | Equal after trimming; case matters |
   | `invoice_date`, `currency` | Equal |
   | `total`, `tax_amount` | Equal at 2 decimal places |
   | `line_items` | Same lines in the same order, and every description, quantity, unit price and amount matches |
   | `status` | Equal |

   Two `null` values count as equal. A failed extraction counts as wrong on every field. For rejected invoices, the report also checks whether the rejection *cause* matches, by code rather than by wording.
4. Prints the report:
   - **Overall:** invoices fully correct, fields correct, and accepted/rejected/failed counts against the expected 7 accepted and 3 rejected.
   - **Field accuracy:** one line per field, followed by every wrong value with the file name, the expected value and the actual value.
   - **Cost per invoice:** input, cache-read, cache-write and output tokens, duration, estimated cost and cost without caching, followed by the total, the mean per invoice, and how many requests read from the prompt cache.

Costs are estimates calculated from the token usage the provider reports and the prices in `src/core/pricing.ts`. They are not billing data.

The command exits with code `0` when the run completes, even if some fields are wrong. It exits with `1` on setup problems: missing samples, no API key, or no database (use `--no-persist` to run without one).

## Project structure

```text
.
├── run.sh                    one-command start: --test (no key) or evaluation (paid)
├── Dockerfile                multi-stage: build → test (test suite) → runtime (non-root)
├── docker-compose.yml        app, db; test and test-db under the "test" profile
├── .env.example              configuration template (copy to .env)
├── .env.test                 connection string of the throwaway test database
├── docs/
│   ├── SPEC.md               implementation specification
│   └── DATASET_ANALYSIS.md   analysis of the sample invoices
├── samples/                  the 10 invoices, expected.json, README.txt
├── src/
│   ├── server.ts             entry point: config, migrations, HTTP server
│   ├── config.ts             environment variables, validated with Zod
│   ├── core/                 business logic, no HTTP, database or SDK imports
│   │   ├── processInvoice.ts the extraction pipeline
│   │   ├── schema.ts         Zod schemas: LLM draft, public result, warning and rejection codes
│   │   ├── normalize/        dates, money, currency, whitespace
│   │   ├── grounding.ts      checks extracted values against the source text
│   │   ├── consistency.ts    warning-only cross-checks
│   │   ├── validate.ts       accept/reject decision (pure function)
│   │   ├── pricing.ts        cost estimates per model
│   │   └── errors.ts         typed errors
│   ├── llm/                  LlmProvider interface, Anthropic adapter, fake provider (tests)
│   ├── prompts/              versioned prompt templates and loader (extraction.v1)
│   ├── db/                   migrations, migration runner, PostgreSQL repository
│   ├── http/                 Fastify app, routes and error mapping
│   └── eval/                 evaluation command, scoring and report
└── tests/                    Vitest suites mirroring src/, plus helpers
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `POST` returns `503` with `"ANTHROPIC_API_KEY is not set."` | No key in `.env`, or the container was started before you added it. Set the key, then run `docker compose up -d app`. The attempt is stored as `failed` with reason `not_configured`. |
| `POST` returns `503` with `"Provider rejected the credentials (HTTP 401)."` | The key is invalid or revoked (`403` means it lacks permission). Fix it in `.env` and recreate the container. Stored as `failed` with reason `authentication`. |
| `./run.sh` evaluation shows `10 failed` and 0% on every field | The key is set but invalid. `run.sh` only checks that a value is present. Each invoice fails with `LLM_UNAVAILABLE`. |
| `503` with `"Provider rate limit reached after retries (HTTP 429)."` | Rate limit on your Anthropic account; wait and retry |
| `502` `LLM_FAILED` | Timeout, connection problem, provider error, refusal, or unusable model output. The `message` says which, and the stored row's `error.reason` gives the exact reason. |
| The app logs `"ANTHROPIC_API_KEY is not set; extraction requests will return 503."` | Expected without a key. `/health` and `GET` still work. |
| `Bind for 127.0.0.1:5432 failed: port is already allocated` (or `:3000`) | Something else uses the port, often a local PostgreSQL. Stop it, or change the host side of the port mapping in `docker-compose.yml`. |
| `Cannot connect to the Docker daemon` / `error during connect` | Docker isn't running. Start Docker Desktop. |
| `./run.sh: Permission denied` | Run `sh run.sh`, or `chmod +x run.sh` |
| `env_file ... required` error from Compose | Compose is older than v2.24; update Docker |

## Limitations

**Implemented:** everything SPEC §17 requires:
- `docker compose up --build` starts the database and the API;
- `POST /v1/invoices/extractions` and `GET /v1/invoices/extractions/:id`;
- storage of accepted, rejected and failed results;
- the evaluation with field accuracy, cost per document and prompt-cache usage.

Also implemented: `/health`, request ids and structured logs, startup migrations, and the Docker test mode.

**Left out on purpose, or not done yet:**
- **No repair attempt.** SPEC §11.2 describes one retry with the validation errors when the model output is malformed. It was deferred, so malformed output fails straight away with `LLM_FAILED`.
- **No list endpoint and no duplicate detection.** `GET /v1/invoices/extractions?status=…` and the `possible_duplicate` warning (§7.1, §8.4) are optional "should" items and are not built.
- **The evaluation prints to the terminal only.** It writes no JSON report file, and has no `--out` or `--no-cache` options.
- **Error responses don't include the stored id** of a failed extraction; find it in the database.
- **Plain text input only.** There is no PDF or OCR, no authentication, no queue and no currency conversion.
- **Money in JSON responses is a number** (for example `1842.3`). It is computed and stored as exact decimals; values with more than 15 significant digits would lose precision in the JSON output only.
- **No real accuracy figures in this repository.** The automated tests use a fake provider, and the accuracy of the real model is known only after running the paid evaluation.

## Local development without Docker

This needs Node.js 22+. The database still runs in Docker. All commands are listed in the Commands section of [CLAUDE.md](CLAUDE.md).

```sh
npm install
npm run check                            # typecheck + tests (offline, no key; DB tests skipped)
npm run db:test:up && npm run test:db    # database tests against a throwaway PostgreSQL on port 5433
npm run db:test:down

cp .env.example .env                     # set ANTHROPIC_API_KEY
docker compose up -d db                  # PostgreSQL on localhost:5432
npm run dev                              # build, then start the API with .env (runs migrations)
npm run build && npm run eval            # paid evaluation from the host
```
