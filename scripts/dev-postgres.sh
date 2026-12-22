#!/usr/bin/env bash
# Start or reuse a local development PostgreSQL container on :5433.
# Existing containers and their data are never removed by this script.
set -euo pipefail
NAME="${DEV_PG_NAME:-offerlog-pg-dev}"
PORT="${DEV_PG_PORT:-5433}"
if docker ps -a --format '{{.Names}}' | grep -q "^${NAME}$"; then
  docker start "${NAME}" >/dev/null
  echo "started existing postgres container ${NAME} on :${PORT}"
else
  docker run -d --name "${NAME}" \
    -e POSTGRES_USER=offerlog -e POSTGRES_PASSWORD=offerlog \
    -e POSTGRES_DB=offerlog \
    -p "${PORT}:5432" postgres:17-alpine >/dev/null
  echo "created postgres container ${NAME} on :${PORT}"
fi
for _ in $(seq 1 30); do
  if docker exec "${NAME}" pg_isready -U offerlog -d offerlog >/dev/null 2>&1; then
    echo "postgres ready on localhost:${PORT}"
    exit 0
  fi
  sleep 1
done
echo "postgres did not become ready" >&2
exit 1
