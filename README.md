# Invoice intake

Extracts structured data from supplier invoice text with an LLM, validates it with deterministic code, stores every result in PostgreSQL, and reports accuracy and cost on the sample set.

- Specification: [docs/SPEC.md](docs/SPEC.md)
- Dataset notes: [docs/DATASET_ANALYSIS.md](docs/DATASET_ANALYSIS.md)
- Changes by phase: [CHANGELOG.md](CHANGELOG.md)

## Run it with Docker

Requires only Docker with Compose. No local Node.js or PostgreSQL.

```sh
cp .env.example .env      # then set ANTHROPIC_API_KEY in .env
./run.sh
```

`run.sh` builds and starts the API and database, waits until both are healthy, then runs the evaluation on the 10 sample invoices and prints field accuracy, accepted/rejected counts and cost. **The evaluation makes real LLM calls and costs money.** On Windows, run it from Git Bash or WSL.

### Without an API key

```sh
./run.sh --test
```

Starts the same services, checks the API's `/health`, then runs the full automated test suite in a container (unit, HTTP, eval scoring, and database tests against a throwaway PostgreSQL). The tests use a fake LLM provider: no Anthropic API calls, no key, no `.env` needed.

The same steps by hand:

```sh
docker compose up --build -d --wait app          # API on http://localhost:3000
docker compose run --rm app npm run eval         # paid: real LLM calls
docker compose down                              # stop (add -v to delete stored results)
```

Migrations run automatically when the app starts. Without an API key the app still starts and serves `/health`; extraction requests return `503 LLM_UNAVAILABLE`.

## API

| Method | Path | |
|---|---|---|
| `GET` | `/health` | Liveness and database check |
| `POST` | `/v1/invoices/extractions` | JSON `{ "text": "...", "source_name"?: "...", "external_id"?: "..." }` or a `text/plain` body |
| `GET` | `/v1/invoices/extractions/:id` | A stored result |

```sh
curl -H "content-type: text/plain" --data-binary @samples/invoices/invoice_01.txt \
  http://localhost:3000/v1/invoices/extractions
```

Accepted and rejected invoices return `201`; response and error formats are in SPEC §7.

## Configuration

All settings are environment variables, listed in [.env.example](.env.example) (SPEC §14). Inside Compose, `DATABASE_URL` and `PORT` are set by `docker-compose.yml`.

## Local development

Needs Node.js 22. See the Commands section of [CLAUDE.md](CLAUDE.md) for everything else.

```sh
npm install
npm run check                  # typecheck + tests (offline, no API key)
npm run db:test:up && npm run test:db   # database integration tests in Docker
```
