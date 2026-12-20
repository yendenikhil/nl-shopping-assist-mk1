#!/usr/bin/env bash
# Builds and (re)starts Shopping Assist NL with Docker Compose (#49). Run from the checkout:
#   ./deploy/docker-install.sh               first install, and every update after `git pull`
#   ./deploy/docker-install.sh --skip-tests  skip the typecheck and tests
#   ./deploy/docker-install.sh --dry-run     print what it would do, change nothing
# The database is in the Docker volume `shopping-assist-nl_data` and survives every update. Each
# run backs it up there (data/backups/) before the new version can migrate it, and gives every
# Store that has never had a Catalogue refresh its first one (about 25 minutes).
set -euo pipefail

SKIP_TESTS=false
DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=true ;;
    --dry-run) DRY_RUN=true ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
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
  run docker build --target check --tag shopping-assist-nl:check .
fi

echo "== Build"
run docker compose build app

# Before the new version starts, which migrates the database. The old one may be running meanwhile.
echo "== Back up the database (the path is inside the Docker volume; README, Backups)"
run docker compose run --rm --no-deps -T app node src/cli/backup.ts || {
  echo "The database could not be backed up, so the update stopped before migrating it." >&2
  exit 1
}

echo "== Start"
run docker compose up -d --remove-orphans
# Old images of the app are left dangling by each rebuild.
run docker image prune -f --filter label=app=shopping-assist-nl >/dev/null

if [ "$DRY_RUN" = false ]; then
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
fi

# So that the app does not keep old prices until Friday. A new install's scheduler fills the same
# Stores at once: only one of the two asks a Store, and the other waits for it.
echo "== First Catalogue refresh of every Store never refreshed (about 25 minutes; the app can be used meanwhile)"
run docker compose exec -T app node src/cli/refresh-catalogue.ts never-refreshed || refresh_failed=true

if [ "$DRY_RUN" = true ]; then exit 0; fi

if [ "${refresh_failed:-false}" = true ]; then
  cat <<FAILED

Not every Store was refreshed (see above). Such a Store keeps its old prices, and the scheduler
tries it again on Friday at 03:00 (after a network failure already at the next 03:00).
FAILED
fi

port=$(docker compose port app 3000 | sed 's/.*://')
cat <<DONE

Running on port ${port}. Open http://<this machine's Tailscale name or IP>:${port}/
  logs           docker compose logs -f app scheduler   (jobs: 07:00 health check, 08:30 Offers, Fri 03:00 refresh)
  status         docker compose ps
  run a job now  docker compose exec app node src/cli/fetch-offers.ts   (or check-connectors.ts, refresh-catalogue.ts all)
  update         git pull && ./deploy/docker-install.sh
DONE
