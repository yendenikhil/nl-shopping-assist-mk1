#!/usr/bin/env bash
# Builds and (re)starts NL Shopping Assist with Docker Compose (#49). Run from the checkout:
#   ./deploy/docker-install.sh               first install, and every update after `git pull`
#   ./deploy/docker-install.sh --skip-tests  skip the typecheck and tests
#   ./deploy/docker-install.sh --dry-run     print what it would do, change nothing
# The database is in the Docker volume `nl-shopping-assist_data` and survives every update.
set -euo pipefail

SKIP_TESTS=false
DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=true ;;
    --dry-run) DRY_RUN=true ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

cd "$(dirname "$0")/.."

run() {
  echo "+ $*"
  if [ "$DRY_RUN" = false ]; then "$@"; fi
}

command -v docker >/dev/null || { echo "Docker is not installed." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 (docker compose) is needed." >&2; exit 1; }
if [ "$DRY_RUN" = false ]; then
  docker info >/dev/null 2>&1 || { echo "Cannot reach the Docker daemon (is it running, and is $(id -un) in the docker group?)." >&2; exit 1; }
fi

if [ "$SKIP_TESTS" = false ]; then
  echo "== Typecheck and tests (in Docker)"
  run docker build --target check --tag nl-shopping-assist:check .
fi

echo "== Build and start"
run docker compose build app
run docker compose up -d --remove-orphans
# Old images of the app are left dangling by each rebuild.
run docker image prune -f --filter label=app=nl-shopping-assist >/dev/null

if [ "$DRY_RUN" = true ]; then exit 0; fi

echo "== Waiting for the app"
for _ in $(seq 1 30); do
  if docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/list').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" 2>/dev/null; then
    ready=true
    break
  fi
  sleep 1
done
if [ "${ready:-false}" != true ]; then
  echo "The app did not answer within 30 s. Its log:" >&2
  docker compose logs --tail 40 app >&2
  exit 1
fi

# A new install has an empty Catalogue: the scheduler fills it from the Stores at once (see its log).

port=$(docker compose port app 3000 | sed 's/.*://')
cat <<DONE

Running on port ${port}. Open http://<this machine's Tailscale name or IP>:${port}/
  logs           docker compose logs -f app scheduler   (jobs: 07:00 health check, 08:30 Offers, Fri 03:00 refresh)
  status         docker compose ps
  run a job now  docker compose exec app node src/cli/fetch-offers.ts   (or check-connectors.ts, refresh-catalogue.ts all)
  update         git pull && ./deploy/docker-install.sh
DONE
