#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
env_file=${FF_COMPOSE_ENV_FILE:-"$script_dir/.env"}

if [ "${1:-}" != "--yes" ]; then
  echo "Refusing reset without --yes. This removes only ff-companybrain-portfolio Compose containers and named volumes." >&2
  exit 2
fi

if [ ! -f "$env_file" ]; then
  echo "Missing private env file: $env_file" >&2
  exit 2
fi

exec docker compose --project-name ff-companybrain-portfolio --env-file "$env_file" \
  -f "$script_dir/compose.portfolio.yml" down --volumes --remove-orphans
