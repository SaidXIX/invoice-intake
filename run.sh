#!/usr/bin/env sh
# Builds and starts the app and database, then:
#   ./run.sh          runs the evaluation on the sample invoices (real LLM calls; costs money)
#   ./run.sh --test   runs the automated tests instead (no API key needed, no LLM calls)
# Needs only Docker with Compose.
set -eu
cd "$(dirname "$0")"

case "${1:-}" in
  "") mode=eval ;;
  --test) mode=test ;;
  *)
    echo "Usage: ./run.sh [--test]"
    exit 2
    ;;
esac

if [ "$mode" = test ]; then
  echo "== Test mode: automated tests with a fake LLM provider. No Anthropic API calls, no API key needed. =="

  echo "Building and starting the app and database..."
  docker compose up --build --detach --wait app
  echo "Checking the running API..."
  docker compose exec -T app wget -qO- http://127.0.0.1:3000/health
  echo

  echo "Running the test suite (including database tests against a throwaway PostgreSQL)..."
  status=0
  docker compose --profile test run --rm --build test || status=$?
  docker compose --profile test rm --stop --force test-db >/dev/null 2>&1 || true

  echo
  if [ "$status" -eq 0 ]; then
    echo "Tests passed. The API is still running at http://localhost:3000. Stop everything with: docker compose down"
  else
    echo "Tests failed (exit code $status)."
  fi
  exit "$status"
fi

echo "== Evaluation mode: real Anthropic API calls on the 10 sample invoices (costs money). =="

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example. Set ANTHROPIC_API_KEY in .env, then run ./run.sh again."
  echo "To test without an API key, run: ./run.sh --test"
  exit 1
fi

# Checks that a key is set without printing it.
key=$(sed -n 's/^ANTHROPIC_API_KEY=//p' .env | tail -n 1 | tr -d "\"' \r")
if [ -z "$key" ] || [ "$key" = "your-anthropic-api-key" ]; then
  echo "ANTHROPIC_API_KEY is not set in .env. Add your key, then run ./run.sh again."
  echo "To test without an API key, run: ./run.sh --test"
  exit 1
fi

echo "Building and starting the app and database..."
docker compose up --build --detach --wait app

echo "Running the evaluation..."
docker compose run --rm app npm run eval

echo
echo "The API is still running at http://localhost:3000. Stop everything with: docker compose down"
