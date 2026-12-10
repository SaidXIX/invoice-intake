#!/usr/bin/env sh
# Builds and starts the app and database, then runs the evaluation on the sample invoices.
# Needs only Docker with Compose. The evaluation makes real LLM calls and costs money.
set -eu
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example. Set ANTHROPIC_API_KEY in .env, then run ./run.sh again."
  exit 1
fi

# Checks that a key is set without printing it.
key=$(sed -n 's/^ANTHROPIC_API_KEY=//p' .env | tail -n 1 | tr -d "\"' \r")
if [ -z "$key" ] || [ "$key" = "your-anthropic-api-key" ]; then
  echo "ANTHROPIC_API_KEY is not set in .env. Add your key, then run ./run.sh again."
  exit 1
fi

echo "Building and starting the app and database..."
docker compose up --build --detach --wait app

echo "Running the evaluation..."
docker compose run --rm app npm run eval

echo
echo "The API is still running at http://localhost:3000. Stop everything with: docker compose down"
