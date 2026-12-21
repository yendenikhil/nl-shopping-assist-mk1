# Shopping Assist NL

A household grocery List with cross-Store price comparison, for one household, running on a Raspberry Pi and reached over Tailscale (ADR-0003). Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`. Coding standards: `CODING_STANDARDS.md`. Spec: issue #1.

## Run it

Needs Node.js 24.7 or later. Node runs the TypeScript directly, so there is no build step. SQLite is Node's built-in `node:sqlite`, so nothing native has to compile on the Pi.

```sh
npm install
npm run dev        # API + phone frontend + SQLite on http://localhost:3000, restarts on change
npm run check      # typecheck + full test suite (what must stay green)
```

Other scripts: `npm test` (tests only), `npm run test:watch`, `npm run typecheck`, `npm start` (no watch), `npm run fetch:offers` (the daily Offer fetch, once), `npm run check:connectors` (the daily Connector health check, once), `npm run refresh:catalogue -- <store>|all` (a Catalogue refresh of one Store or all, see Catalogue refresh).

The Catalogue starts empty. The scheduler fills it from the Stores (see Scheduled jobs); without it, fill it once (real requests to every Store, over ten minutes):

```sh
npm run refresh:catalogue -- all
```

Jumbo starts empty either way: its Listings come in as you search (see Autocomplete).

Environment: `PORT` (3000), `HOST` (`0.0.0.0`, so phones on the tailnet can connect), `DATABASE_PATH` (`data/shopping.db`, git-ignored).

### First start

Until an Owner exists, every start writes a setup code to the log (`docker compose logs app`). The app opens on a setup page that asks for it, makes the first Owner and their Household, and lets them tick the Stores to read. Nothing is asked of a Store before that. An installation that upgrades from before sign-in names its existing Household on the same page and keeps its List. After setup the page is gone and the code is no longer written (ADR-0012).

A forgotten password is replaced through a reset link that an Owner makes for the Member (`POST /api/members/:id/reset`). For an Owner, run `docker compose exec app npm run reset:link -- "Name"` and open the printed path on the app's address; the login page says so. A link works once, for 24 hours.

### Before you choose Stores

This app reads prices from the Stores' own websites and app services. No Store has approved it, and any of them may block it or change its service at any time.

Jumbo's and Dirk's terms of use forbid automated reading of their sites. Whether those terms apply to someone without an account has not been settled for an app like this one; if you have an account with a Store, you may have agreed to its terms. You decide which Stores your installation reads, and you are responsible for that choice.

The app names itself to each Store, asks slowly, and stops a Store's weekly refresh when that Store blocks it. If a Store asks you to stop, turn it off and open an issue. This is not legal advice.

### Install with Docker

Docker is the only supported install. On a machine with Docker and Compose v2, from a checkout:

```sh
git clone https://github.com/yendenikhil/shopping-assist-nl.git && cd shopping-assist-nl
docker compose up -d                # first install
docker compose pull && docker compose up -d   # every update
```

`compose.yaml` has one service (`app`), one port and one volume (`shopping-assist-nl_data`, the database, which survives every update). The image is the published `ghcr.io/yendenikhil/shopping-assist-nl:1`; for a local build run `docker build -t ghcr.io/yendenikhil/shopping-assist-nl:1 .` (`Dockerfile`, `node:24-slim`). The app starts its own scheduler (see Scheduled jobs), so there is no second service. Back up the database before an update (see Backups). An update refreshes no Catalogue: Stores keep their prices until the next Friday run, except a chosen Store with no Listings, which is filled at once.

Settings: a `.env` file next to `compose.yaml`, read by Compose: `HOST_PORT` (3000) and `BIND_ADDRESS` (`0.0.0.0`). Everyone signs in with a name and a password, and login cannot be turned off (ADR-0012). Docker's published ports bypass `ufw`, so set `BIND_ADDRESS` to the machine's Tailscale IP to keep it on the tailnet. The container's health check is `GET /api/health`, which answers `200 ok`. Logs: `docker compose logs -f app`. A job by hand: `docker compose exec app node src/cli/fetch-offers.ts`.

### Backups

Back up the database before every update: `docker compose exec app node src/cli/backup.ts` prints where. A backup is one consistent file, `backups/shopping-<time in UTC>.db` beside the database (`data/backups/`, under Docker in the volume), made by `node src/cli/backup.ts`, which is also safe to run by hand while the app is running. The app also backs itself up on start whenever migrations are pending (`backups/shopping-before-migration-<time>.db`); the last 5 of those are kept, and backups made by hand are never deleted. All pending migrations run in one transaction, so a failing one leaves the database as it was; a database written by a newer version makes the app refuse to start (see Rolling back below). To copy them off a Docker install: `docker compose cp app:/app/data/backups ./backups`.

**Restoring** puts the database back as it was; what changed since the backup is lost. Stop the app first, and remove the `-wal` and `-shm` files: they belong to the database being replaced.

**Rolling back to the previous version.** An older version cannot run on a database a newer one has migrated, so restore the backup made before the update *and* check out the version from before it, in one go: starting the new version on the restored database migrates it again. `git reflog` shows the commit you were on before `git pull`. Note these commands first: the older version's README may not have them.

```sh
docker compose stop app
docker compose run --rm --no-deps app ls data/backups
docker compose run --rm --no-deps app sh -c 'cp data/backups/<backup>.db data/shopping.db && rm -f data/shopping.db-wal data/shopping.db-shm'
git checkout <commit>                  # rolling back only
docker compose up -d --build           # with the older checkout when rolling back; to restore only: docker compose up -d
```

`git checkout main` returns to the newest version later.

### Scheduled jobs

One scheduler, `src/scheduler/run-scheduler.ts`, started by the server in its own process (`npm run dev` has it too), runs the daily jobs (`src/scheduler/daily-jobs.ts`) and the weekly Catalogue refresh (`src/scheduler/weekly-refresh.ts`). Times are Europe/Amsterdam, summer time included.

#### Your installation's times

Each installation draws its own times once, at random, and keeps them in `timetable.json` next to the database (delete it to draw again). There is no setting for them, so that installations do not all ask the Stores at the same moment (ADR-0010). The daily jobs fall between 06:00 and 09:00, the health check first; the weekly refresh starts on one night of the week between 00:00 and 05:00. The scheduler prints them when it starts.

#### Daily jobs

| Time | Job | If it fails |
|---|---|---|
| 06:00–09:00, first | Connector health check (`check-connectors.ts`) | not retried: a Store that is down is not asked again and again |
| 06:00–09:00, after the health check | Offer fetch (`fetch-offers.ts`) | retried every 20 min, 4 tries a day |

The scheduler checks once a minute and runs each due job as its own process, one at a time. It records each day's runs in `scheduler.json` next to the database, so a restart neither repeats a run nor loses one, and a daily job missed while the machine was off is caught up when it is back. The jobs and the server share the SQLite file (WAL mode, 30 s busy timeout); a `transaction()` takes the write lock when it starts, so it waits for another process's write instead of failing.

#### Weekly Catalogue refresh

On **its night of the week** (00:00–05:00 start) each Store is refreshed from the Store itself, one after another (see Catalogue refresh).

- **Machine off.** A run that did not begin within the hour after its start was missed. It is made at the next start, whatever the day, never when the machine comes back. The run after it is on the usual night again. A run that did begin goes on to every Store, however long the ones before take.
- **A network failure** is tried again 20 minutes later, at most 3 times that night (until 06:00), for that Store only. After that it waits for the next night.
- **A block**, or any other failure (a refused answer, say), is not retried before the next Friday.
- **A Store with no Listings** (a new install) is filled at once, whatever the time, with the same 3 retries after a network failure. Jumbo is left out until the Catalogue has Jumbo Listings, as its refresh only re-prices those. So a new install fills itself from the Stores, except Jumbo, which starts empty.
- **One Store failing** does not stop the Stores after it.
- **A restart** neither repeats nor loses a run: what each refresh brought is in the database, and `scheduler.json` holds when each was started. A refresh cut off midway has written nothing; it is started again 20 minutes later if it is still before 04:00, otherwise at the next 03:00, as are the Stores the run had not come to. No Store is started more than 4 times a day.
- **A Store being refreshed** by hand is left alone until that run is done.

How the code is built: [docs/dev/how-it-works.md](docs/dev/how-it-works.md).

### Update check

Once at start and once a day (at a random time between 06:00 and 09:00), the Installation asks GitHub for two things, with no account or token: the latest release of this repo and `notices.json` from `main`. GitHub sees the Installation's address and the User-Agent `shopping-assist-nl`, without the version. Members see the running version in Settings; Owners also see a newer stable release, with a warning for a new major. `notices.json` can tell that a Connector is broken, or withdraw a Store at its request. An Owner can turn the check off in Settings; that also stops a withdrawal from reaching the Installation. See [ADR-0015](docs/adr/0015-installations-read-notices-from-github.md).

## Licence

Released under the GNU Affero General Public License, version 3 or any later version (`AGPL-3.0-or-later`, see `LICENSE` and [ADR-0008](docs/adr/0008-released-under-agpl.md)). Copyright (c) 2026 Nik.

- **Covered**: the code, the tests, the documentation and the ADRs.
- **Not covered**: the skills in `.claude/skills/`, which keep their own licences, and the Stores' names and data, including the recorded answers in `test/recordings/`.
- **Contributions** come in under the same licence, with no contributor agreement.
- If you change the app and let others use it over a network, offer them your changed source. The More page links to it; set `SOURCE_URL` to its address.
