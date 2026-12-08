#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_name=${FF_COMPOSE_PROJECT_NAME:-ff-companybrain-portfolio}
env_file=${FF_COMPOSE_ENV_FILE:-"$script_dir/.env"}

if [ ! -f "$env_file" ]; then
  echo "Missing private env file: $env_file" >&2
  echo "Create $env_file with the required values (see deploy/compose/compose.portfolio.yml for the variable list)." >&2
  exit 2
fi

echo "Building and starting the portfolio stack (7 services + migrate)..."
docker compose \
  --project-name "$project_name" \
  --env-file "$env_file" \
  -f "$script_dir/compose.portfolio.yml" \
  up --build --detach

echo "Waiting for web to become healthy..."
for i in $(seq 1 60); do
  status=$(docker inspect --format '{{.State.Health.Status}}' "${project_name}-web-1" 2>/dev/null || echo "missing")
  if [ "$status" = "healthy" ]; then
    echo "web is healthy: http://localhost:${WEB_PORT:-3000}"
    exit 0
  fi
  sleep 5
done

echo "web did not become healthy within 5 minutes" >&2
docker compose --project-name "$project_name" --env-file "$env_file" \
  -f "$script_dir/compose.portfolio.yml" ps >&2 || true
exit 1
