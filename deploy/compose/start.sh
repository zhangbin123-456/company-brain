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

# 拒绝模板占位值：防止用 .env.example 原样启动（与 up.sh 同一检查口径）。
require_real_value() {
  key=$1
  value=$(sed -n "s/^${key}=//p" "$env_file" | tail -n 1)
  case "$value" in
    ''|*CHANGE_ME*|change-me-internal-token|*'<'*|*'>'*)
      echo "Refusing to start: replace $key in $env_file" >&2
      exit 2
      ;;
  esac
}

for key in \
  POSTGRES_BOOTSTRAP_PASSWORD POSTGRES_MIGRATOR_PASSWORD \
  IDENTITY_APP_PASSWORD PLATFORM_APP_PASSWORD AGENT_APP_PASSWORD \
  TRADITIONAL_APP_PASSWORD GRAPH_APP_PASSWORD ADMIN_PASSWORD NEO4J_PASSWORD \
  RAG_INTERNAL_TOKEN EMBEDDING_API_KEY AGENT_API_KEY
do
  require_real_value "$key"
done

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
