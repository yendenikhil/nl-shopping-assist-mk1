#!/usr/bin/env bash
# Builds and deploys NL Shopping Assist on a Linux machine with systemd (a Pi or a VM).
#
#   git clone <repo> && cd nl-shopping-assist-mk1 && ./deploy/install.sh    # first install
#   git pull && ./deploy/install.sh                                         # update
#
# Run it as the user the app should run as (not root); it asks for sudo for the systemd steps.
# Safe to run again: it reinstalls dependencies, re-runs the checks, rewrites the systemd units
# for this checkout and restarts the server. Your database (data/) and /etc/nl-shopping-assist.env
# are never overwritten.
#
# Options:
#   --skip-tests   skip the typecheck and test suite (faster updates on a slow machine)
#   --dry-run      print the systemd units and commands instead of installing anything
set -euo pipefail

SKIP_TESTS=0
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h | --help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="$(id -un)"
ENV_FILE=/etc/nl-shopping-assist.env
UNIT_DIR=/etc/systemd/system
SERVER_UNIT=nl-shopping-assist.service
TIMERS=(nl-shopping-assist-import.timer nl-shopping-assist-offers.timer nl-shopping-assist-health.timer)

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nError: %s\n' "$*" >&2; exit 1; }
run() { if [ "$DRY_RUN" = 1 ]; then echo "+ $*"; else "$@"; fi; }

cd "$APP_DIR"

if [ "$(id -u)" = 0 ] && [ "$DRY_RUN" = 0 ]; then
  fail "run this as the user the app should run as, not as root (it uses sudo where it must)"
fi
if [ "$DRY_RUN" = 0 ]; then
  command -v systemctl >/dev/null || fail "systemd (systemctl) not found; this script installs systemd services"
fi

step "Checking Node.js (22.18 or later)"
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "node not found. Install Node.js 22.18+ first, e.g. https://nodejs.org/en/download (Linux, nvm or NodeSource)"
"$NODE_BIN" -e '
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 18)) {
    console.error(`Node ${process.versions.node} is too old: 22.18 or later is needed (it runs TypeScript directly)`);
    process.exit(1);
  }
  console.log(`Node ${process.versions.node} at ${process.execPath}`);
' || fail "upgrade Node.js"

step "Installing dependencies"
run npm ci --no-audit --no-fund

if [ "$SKIP_TESTS" = 0 ]; then
  step "Typecheck and tests"
  run npm run check
else
  step "Skipping typecheck and tests (--skip-tests)"
fi

step "Preparing the data folder"
run mkdir -p data

# The units in deploy/systemd are written for User=pi in /home/pi/nl-shopping-assist; point them
# at this checkout, this user and this node binary.
render_unit() {
  sed -e "s|^User=.*|User=${APP_USER}|" \
    -e "s|^WorkingDirectory=.*|WorkingDirectory=${APP_DIR}|" \
    -e "s|^ExecStart=/usr/bin/env node |ExecStart=${NODE_BIN} |" \
    "$1"
}

step "Installing systemd units into ${UNIT_DIR}"
for unit in deploy/systemd/*.service deploy/systemd/*.timer; do
  name="$(basename "$unit")"
  if [ "$DRY_RUN" = 1 ]; then
    echo "--- ${UNIT_DIR}/${name}"
    render_unit "$unit"
  else
    render_unit "$unit" | sudo tee "${UNIT_DIR}/${name}" >/dev/null
    echo "  ${name}"
  fi
done

if [ -e "$ENV_FILE" ]; then
  step "Keeping your settings in ${ENV_FILE}"
else
  step "Writing default settings to ${ENV_FILE}"
  ENV_CONTENT="# NL Shopping Assist server settings; edit, then: sudo systemctl restart ${SERVER_UNIT}
# HOST=0.0.0.0 listens on every network interface: anyone who can reach this machine can use the
# app (no login, ADR-0003). Keep it behind Tailscale or a firewall, or use 127.0.0.1.
PORT=3000
HOST=0.0.0.0
DATABASE_PATH=data/shopping.db"
  if [ "$DRY_RUN" = 1 ]; then echo "$ENV_CONTENT"; else echo "$ENV_CONTENT" | sudo tee "$ENV_FILE" >/dev/null; fi
fi

step "Starting the server and the daily timers"
run sudo systemctl daemon-reload
run sudo systemctl enable "$SERVER_UNIT" "${TIMERS[@]}"
run sudo systemctl restart "$SERVER_UNIT"
run sudo systemctl start "${TIMERS[@]}"

[ "$DRY_RUN" = 1 ] && { echo; echo "Dry run: nothing was installed."; exit 0; }

# The port the server listens on, from the settings file.
PORT="$(sed -n 's/^PORT=//p' "$ENV_FILE" | tail -1)"
PORT="${PORT:-3000}"

step "Waiting for the server on port ${PORT}"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/list" >/dev/null 2>&1; then UP=1; break; fi
  sleep 1
done
if [ "${UP:-0}" != 1 ]; then
  sudo journalctl -u "$SERVER_UNIT" -n 30 --no-pager || true
  fail "the server did not answer on port ${PORT}; see the log above"
fi
echo "  up"

# A new install has an empty catalogue: import it once now instead of waiting for 08:00.
DB_PATH="$(sed -n 's/^DATABASE_PATH=//p' "$ENV_FILE" | tail -1)"
DB_PATH="${DB_PATH:-data/shopping.db}"
LISTINGS="$("$NODE_BIN" -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1], { readOnly: true });
  console.log(db.prepare("SELECT COUNT(*) AS n FROM listings").get().n);
' "$DB_PATH" 2>/dev/null || echo 0)"
if [ "$LISTINGS" = 0 ]; then
  step "Empty catalogue: importing the Baseline catalogue now (about 10 MB, a minute or two)"
  sudo systemctl start nl-shopping-assist-import.service || echo "  The import failed; it retries on its timer. Log: journalctl -u nl-shopping-assist-import"
fi

step "Done"
cat <<EOF
  App:      http://$(hostname):${PORT}   (on this machine: http://127.0.0.1:${PORT})
  Settings: ${ENV_FILE}   (then: sudo systemctl restart ${SERVER_UNIT})
  Logs:     journalctl -u ${SERVER_UNIT} -f
  Timers:   systemctl list-timers 'nl-shopping-assist-*'
  Update:   git pull && ./deploy/install.sh
EOF
