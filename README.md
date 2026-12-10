# Invoice intake

An HTTP service that turns supplier invoice text into structured data. Claude reads the invoice; deterministic code normalizes the values, checks them against the source text and decides whether the invoice is accepted or rejected. Every result is stored in PostgreSQL, including failed extractions. An eval command measures field accuracy and cost on the 10 sample invoices in `samples/`.

- Specification: [docs/SPEC.md](docs/SPEC.md)
- Dataset notes: [docs/DATASET_ANALYSIS.md](docs/DATASET_ANALYSIS.md)
- Change history: [CHANGELOG.md](CHANGELOG.md)

## How it works

The LLM reads, the code decides. For each invoice:

1. The text is checked (1–100,000 characters) and sent to the model with a versioned prompt (`src/prompts/`). The invoice is wrapped in `<invoice>` tags and treated as data.
2. The model returns structured JSON, validated with Zod. Refusals, truncated or malformed output count as a failed extraction.
3. Code normalizes dates to ISO, parses amounts as exact decimals and maps currency symbols to ISO codes. A bare `$` is assumed to be USD and adds a `currency_assumed_usd` warning.
4. Supplier name and invoice number must appear in the source text, otherwise they're discarded.
5. The invoice is **accepted** if supplier, invoice number, a valid date, currency and total are present, and line items plus tax equal the total. Otherwise it's **rejected** with every reason listed. Smaller inconsistencies are reported as warnings.
6. The result is stored and returned.

A rejected invoice is a normal result (`201`). Only provider problems are HTTP errors (`502`/`503`), and those are stored with `status = 'failed'`.

Stack: Node.js 22, TypeScript, Fastify, Zod, decimal.js, PostgreSQL 16, Vitest, Docker Compose, Anthropic SDK.

## Prerequisites

- Docker with Compose v2.24+
- A POSIX shell for `run.sh` (Linux/macOS terminal, Git Bash or WSL)
- An Anthropic API key, only for real extraction and the eval
- Optional: Node.js 22+ for local development

Ports 3000 (API) and 5432 (PostgreSQL) must be free.

## Configuration

```sh
cp .env.example .env
```

The only value you need to set is `ANTHROPIC_API_KEY`. Everything else has working defaults; see `.env.example` and SPEC §14. Useful ones:

| Variable | Default | Purpose |
|---|---|---|
| `LLM_MODEL` | `claude-opus-5-5` | Model id |
| `LLM_CACHE` | `true` | Prompt caching |
| `AMOUNT_TOLERANCE` | `0.00` | Allowed difference for "line items + tax = total" |
| `LOG_LEVEL` | `info` | Log level |

Without a key the app still starts, but extraction returns `503`. `.env` is git-ignored; `.env.test` is committed on purpose and holds only the throwaway test database URL.

## Getting started

Run the tests in Docker (no API key needed):

```sh
./run.sh --test
```

This builds the images, starts the API and PostgreSQL, checks health and runs the full test suite against a throwaway database.

Start the app with your key:

```sh
cp .env.example .env    # set ANTHROPIC_API_KEY
docker compose up --build -d --wait app
```

The API is on http://localhost:3000 and migrations run at startup. After changing `.env`, run `docker compose up -d app` to pick it up.

Run the paid eval (10 model calls):

```sh
./run.sh
```

Stop everything:

```sh
docker compose down        # keeps stored results
docker compose down -v     # also deletes the database volume
```

If `./run.sh` says "Permission denied", use `sh run.sh`.

The same steps without `run.sh`:

```sh
docker compose up --build -d --wait app              # start app + db
docker compose --profile test run --rm --build test  # test suite (no key)
docker compose run --rm app npm run eval             # eval (paid)
```

Note: the automated tests use a fake LLM provider. They prove the code around the model works, not how accurate the real model is. Only the eval measures that.

## Using the API

Submit an invoice (on Windows PowerShell use `curl.exe` and put the command on one line):

```sh
curl -i -H "Content-Type: text/plain" \
  --data-binary @samples/invoices/invoice_01.txt \
  http://localhost:3000/v1/invoices/extractions
```

Or as JSON, with optional `source_name` and `external_id`:

```sh
curl -H "Content-Type: application/json" \
  -d '{"text": "Acme Supplies Ltd\nInvoice no. A-100\nDate: 2026-05-04\nWidget 2 x 50.00 100.00\nVAT EUR 15.00\nTotal EUR 115.00", "source_name": "manual-test.txt"}' \
  http://localhost:3000/v1/invoices/extractions
```

Fetch a stored result by the `id` from the response:

```sh
curl http://localhost:3000/v1/invoices/extractions/<id>
```

### Endpoints

| Endpoint | Description |
|---|---|
| `GET /health` | `200` if the server and database are up, `503` otherwise |
| `POST /v1/invoices/extractions` | Extracts, validates and stores one invoice. Body is `text/plain` or JSON `{"text", "source_name?", "external_id?"}` |
| `GET /v1/invoices/extractions/:id` | Returns a stored result (accepted, rejected or failed), or `404` |

`POST` status codes:

| Status | Meaning |
|---|---|
| `201` | Stored, accepted or rejected |
| `400` | Invalid request |
| `413` | Body over 256 KB or text over 100,000 characters |
| `502` | Provider error, timeout, refusal or unusable output (stored as `failed`) |
| `503` | API key missing or rejected, or rate limited (stored as `failed`) |

The response contains `status`, `rejection_reasons`, the extracted fields (`supplier_name`, `invoice_number`, `invoice_date`, `invoice_date_raw`, `currency`, `total`, `tax_amount`, `line_items`), `warnings` and `processing_metadata` (model, tokens, estimated cost). Full field and code lists are in SPEC §5 and §7.

## Inspecting the database

```sh
docker compose exec db psql -U invoice -d invoice_intake
```

Results are in `invoice_extractions` (schema in `src/db/migrations/001_init.sql`). For example:

```sql
SELECT id, created_at, status, source_name, supplier_name, total
FROM invoice_extractions ORDER BY created_at DESC LIMIT 10;

SELECT id, source_name, error->>'code' AS code, error->>'message' AS message
FROM invoice_extractions WHERE status = 'failed';
```

You can also connect a GUI client to `localhost:5432` (database `invoice_intake`, user and password `invoice`).

## Evaluation

The eval runs the 10 samples through the same `processInvoice` code as the API, compares the results with `samples/expected.json` and prints field accuracy, cost per invoice and prompt cache usage. It needs a valid key and costs money.

```sh
./run.sh                                                   # build, start, then evaluate
docker compose run --rm app npm run eval                   # evaluate only
docker compose run --rm app npm run eval -- --no-persist   # don't store results
```

Scoring rules are in SPEC §10.3. Costs are estimates from reported token usage and the prices in `src/core/pricing.ts`.

## Project structure

```text
src/
  core/      pipeline, schemas, normalization, grounding, validation, pricing
  llm/       provider interface, Anthropic adapter, fake provider for tests
  prompts/   versioned prompt templates
  db/        migrations and repository
  http/      Fastify app and routes
  eval/      eval command and scoring
tests/       Vitest suites mirroring src/
samples/     the 10 invoices and expected.json
docs/        spec and dataset analysis
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `503` "ANTHROPIC_API_KEY is not set." | Add the key to `.env`, then `docker compose up -d app` |
| `503` "Provider rejected the credentials" | Key is invalid; fix it and recreate the container |
| Eval shows `10 failed` | Key is set but invalid (`run.sh` only checks it's present) |
| Port 3000 or 5432 already allocated | Stop the other service, often a local PostgreSQL |
| `Cannot connect to the Docker daemon` | Start Docker |
| `env_file ... required` | Update Docker Compose to v2.24+ |

## Limitations

- No repair retry for malformed model output (SPEC §11.2); it fails straight away with `502`.
- No list endpoint or duplicate detection (optional in the spec).
- The eval prints to the terminal only, no JSON report.
- Error responses don't include the stored id of a failed extraction; find it in the database.
- Plain text only: no PDF/OCR, auth, queues or currency conversion.
- Money in JSON responses is a number; it's computed and stored as exact decimals.

## Local development without Docker

Needs Node.js 22+. The database still runs in Docker. All commands are listed in [CLAUDE.md](CLAUDE.md).

```sh
npm install
npm run check                            # typecheck + tests (no key; DB tests skipped)
npm run db:test:up && npm run test:db    # DB tests on a throwaway PostgreSQL (port 5433)
npm run db:test:down

cp .env.example .env                     # set ANTHROPIC_API_KEY
docker compose up -d db                  # PostgreSQL on localhost:5432
npm run dev                              # build and start the API
npm run build && npm run eval            # paid eval from the host
```
