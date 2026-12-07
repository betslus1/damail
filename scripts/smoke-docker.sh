#!/usr/bin/env bash
# Smoke-test a locally built final image against a fresh, disposable PostgreSQL.
# No host ports, production volumes, or credentials are used.
set -euo pipefail

image="${1:?Usage: bash scripts/smoke-docker.sh IMAGE}"
docker image inspect "$image" >/dev/null
suffix="$(openssl rand -hex 8)"
network="damail-smoke-$suffix"
db="$network-db"
app="$network-app"
password="$(openssl rand -hex 16)"
master_key="$(openssl rand -hex 32)"

cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    docker logs --tail 200 "$app" 2>&1 || true
    docker inspect --format '{{json .State.Health}}' "$app" 2>&1 || true
    docker logs --tail 50 "$db" 2>&1 || true
  fi
  docker rm -fv "$app" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

docker network create --internal "$network" >/dev/null
docker run -d --name "$db" --network "$network" \
  -e POSTGRES_USER=damail -e POSTGRES_PASSWORD="$password" \
  -e POSTGRES_DB=damail_smoke pgvector/pgvector:pg17 >/dev/null

for ((i=0; i<60; i++)); do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U damail -d damail_smoke >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
docker exec "$db" pg_isready -h 127.0.0.1 -U damail -d damail_smoke

docker run -d --name "$app" --network "$network" \
  -e DATABASE_URL="postgres://damail:$password@$db:5432/damail_smoke" \
  -e MASTER_KEY="$master_key" -e SYNC_ENABLED=false \
  -e UPDATE_CHECK=false "$image" >/dev/null

for ((i=0; i<90; i++)); do
  if [[ "$(docker inspect --format '{{.State.Running}}' "$app")" != true ]]; then
    echo "DaMail exited before becoming healthy" >&2
    exit 1
  fi
  if [[ "$(docker inspect --format '{{.State.Health.Status}}' "$app")" == healthy ]]; then
    docker exec "$app" sh -ec 'test "$(id -u)" -ne 0; wget -qO- http://127.0.0.1:8787/healthz'
    echo
    echo "Final image passed startup and healthcheck with a fresh database."
    exit 0
  fi
  sleep 2
done
echo "DaMail did not become healthy within the smoke-test deadline" >&2
exit 1
