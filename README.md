# Shopping Assist NL

A household grocery List with cross-Store price comparison, for one household, running on a Raspberry Pi and reached over Tailscale (ADR-0003). Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`. Coding standards: `CODING_STANDARDS.md`. Spec: issue #1.

## Run it

Needs Node.js 22.18 or later. Node runs the TypeScript directly, so there is no build step. SQLite is Node's built-in `node:sqlite`, so nothing native has to compile on the Pi.

```sh
npm install
npm run dev        # API + phone frontend + SQLite on http://localhost:3000, restarts on change
npm run check      # typecheck + full test suite (what must stay green)
```

Other scripts: `npm test` (tests only), `npm run test:watch`, `npm run typecheck`, `npm start` (no watch, for the Pi), `npm run fetch:offers` (the daily Offer fetch, once), `npm run check:connectors` (the daily Connector health check, once), `npm run refresh:catalogue -- <store>|all` (a Catalogue refresh of one Store or all, see Catalogue refresh), `npm run scheduler` (the daily jobs and the weekly Catalogue refresh, see Scheduled jobs).

The Catalogue starts empty. The scheduler fills it from the Stores (see Scheduled jobs); without it, fill it once (real requests to every Store, over ten minutes):

```sh
npm run refresh:catalogue -- all
```

Jumbo starts empty either way: its Listings come in as you search (see Autocomplete).

Environment: `PORT` (3000), `HOST` (`0.0.0.0`, so phones on the tailnet can connect), `DATABASE_PATH` (`data/shopping.db`, git-ignored).

### Install on a Pi or VM (systemd)

On a Linux machine with systemd, from a checkout, as the user the app should run as (not root):

```sh
git clone https://github.com/yendenikhil/shopping-assist-nl.git && cd shopping-assist-nl
./deploy/install.sh          # first install
git pull && ./deploy/install.sh   # every update
```

`deploy/install.sh` checks Node (22.18+), runs `npm ci` and `npm run check` (`--skip-tests` skips the checks), and installs the units in `deploy/systemd/` into `/etc/systemd/system` for this checkout, this user and this `node` (so nvm works): the server (`shopping-assist-nl.service`) and the scheduler of the daily jobs and the weekly Catalogue refresh (`shopping-assist-nl-scheduler.service`), both restarted on failure and started at boot. Older installs had three timers for the jobs; the script removes them. An update first stops the scheduled jobs (they run from the checkout, so the new version of one would migrate the database) and backs up the database (see Backups); if the backup fails, it stops there. It then restarts the server, waits until it answers, restarts the scheduler and runs the first Catalogue refresh (see First refresh after an update). Settings go in `/etc/shopping-assist-nl.env` (`PORT`, `HOST`, `DATABASE_PATH`), which both read. The script writes it on the first run and never overwrites it. The database in `data/` is never overwritten. `--dry-run` prints the units and commands without installing anything. After a Node upgrade, run the script again so the units point at the new `node`.

### Install with Docker

On a machine with Docker and Compose v2, from a checkout:

```sh
git clone https://github.com/yendenikhil/shopping-assist-nl.git && cd shopping-assist-nl
./deploy/docker-install.sh          # first install
git pull && ./deploy/docker-install.sh   # every update
```

The script runs the typecheck and tests in a build stage (`docker build --target check`, skip with `--skip-tests`), builds the image (`Dockerfile`, `node:24-slim`), backs up the database (see Backups; if that fails, it stops and the old version keeps running), starts `compose.yaml`: the `app` service and the `scheduler` service (the daily jobs and the weekly Catalogue refresh), from the same image, and runs the first Catalogue refresh (see First refresh after an update). The database is in the Docker volume `shopping-assist-nl_data` and survives every update. The image is built on the machine that runs it, so it is native there (an amd64 VM gets an amd64 image, whatever the development machine is). `--dry-run` prints the commands.

Settings: a `.env` file next to `compose.yaml`, read by Compose: `HOST_PORT` (3000) and `BIND_ADDRESS` (`0.0.0.0`). The app has no login (ADR-0003), and Docker's published ports bypass `ufw`, so set `BIND_ADDRESS` to the machine's Tailscale IP to keep it on the tailnet. Logs: `docker compose logs -f app scheduler`. A job by hand: `docker compose exec app node src/cli/fetch-offers.ts`.

### First refresh after an update

Both scripts end by running `refresh-catalogue.ts never-refreshed`: the first Catalogue refresh of every Store that has never had a successful one, so the app does not keep old prices until Friday. It takes about 25 minutes, mostly Jumbo, and the app can be used meanwhile. Each Store is printed as it finishes. One that fails is named with its reason, keeps its old prices and does not stop the update; the scheduler tries it again. Running the update again refreshes only the Stores still without one, so after a block, wait for the scheduler rather than running the update again. If the update is cut off during the refresh, run it again (or leave it to Friday). On a new install the scheduler fills the empty Stores at the same moment: only one of the two asks a Store, and the update waits for the other and says how it went.

### Backups

Every run of either script backs up the database before the new version can migrate it, and prints where. A backup is one consistent file, `backups/shopping-<time in UTC>.db` beside the database (`data/backups/`, under Docker in the volume), made by `node src/cli/backup.ts`, which is also safe to run by hand while the app is running. Nothing deletes old backups. To copy them off a Docker install: `docker compose cp app:/app/data/backups ./backups`.

**Restoring** puts the database back as it was; what changed since the backup is lost. Stop the app first, and remove the `-wal` and `-shm` files: they belong to the database being replaced.

**Rolling back to the previous version.** An older version cannot run on a database a newer one has migrated, so restore the backup made by the update *and* check out the version from before it, in one go: starting the new version on the restored database migrates it again. `git reflog` shows the commit you were on before `git pull`. Note these commands first: the older version's README may not have them.

Under systemd:

```sh
sudo systemctl stop shopping-assist-nl shopping-assist-nl-scheduler
ls data/backups                        # pick the one the update printed
cp data/backups/<backup>.db data/shopping.db
rm -f data/shopping.db-wal data/shopping.db-shm
git checkout <commit>                  # rolling back only
./deploy/install.sh                    # rolling back only; to restore only: sudo systemctl start shopping-assist-nl shopping-assist-nl-scheduler
```

With Docker:

```sh
docker compose stop app scheduler
docker compose run --rm --no-deps app ls data/backups
docker compose run --rm --no-deps app sh -c 'cp data/backups/<backup>.db data/shopping.db && rm -f data/shopping.db-wal data/shopping.db-shm'
git checkout <commit>                  # rolling back only
./deploy/docker-install.sh             # rolling back only; to restore only: docker compose up -d
```

`git checkout main` returns to the newest version later. Under systemd, use the `DATABASE_PATH` of `/etc/shopping-assist-nl.env` if it is not `data/shopping.db`.

### Scheduled jobs

One scheduler, `src/cli/scheduler.ts` (`npm run scheduler`), runs the daily jobs (`src/scheduler/daily-jobs.ts`) and the weekly Catalogue refresh (`src/scheduler/weekly-refresh.ts`): the systemd scheduler service and the Docker `scheduler` service both run it, so the jobs and their times are the same either way. Times are Europe/Amsterdam, summer time included.

#### Daily jobs

| Time | Job | If it fails |
|---|---|---|
| 07:00 | Connector health check (`check-connectors.ts`) | not retried: a Store that is down is not asked again and again |
| 08:30 | Offer fetch (`fetch-offers.ts`) | retried every 20 min, 4 tries a day |

The scheduler checks once a minute and runs each due job as its own process, one at a time. It records each day's runs in `scheduler.json` next to the database, so a restart neither repeats a run nor loses one, and a daily job missed while the machine was off is caught up when it is back. The jobs and the server share the SQLite file (WAL mode, 30 s busy timeout); a `transaction()` takes the write lock when it starts, so it waits for another process's write instead of failing.

#### Weekly Catalogue refresh

On **Friday at 03:00** each Store is refreshed from the Store itself, one after another (see Catalogue refresh), so prices are fresh for the weekend.

- **Machine off.** A run that did not begin between 03:00 and 04:00 was missed. It is made at the next 03:00, whatever the day, never when the machine comes back. The run after it is on Friday again. A run that did begin goes on to every Store, however long the ones before take.
- **A network failure** is tried again 20 minutes later, at most 3 times that night (until 06:00), for that Store only. After that it waits for the next Friday.
- **A block**, or any other failure (a refused answer, say), is not retried before the next Friday.
- **A Store with no Listings** (a new install) is filled at once, whatever the time, with the same 3 retries after a network failure. Jumbo is left out until the Catalogue has Jumbo Listings, as its refresh only re-prices those. So a new install fills itself from the Stores, except Jumbo, which starts empty.
- **One Store failing** does not stop the Stores after it.
- **A restart** neither repeats nor loses a run: what each refresh brought is in the database, and `scheduler.json` holds when each was started. A refresh cut off midway has written nothing; it is started again 20 minutes later if it is still before 04:00, otherwise at the next 03:00, as are the Stores the run had not come to. No Store is started more than 4 times a day.
- **A Store being refreshed** by an update or by hand is left alone until that run is done.

How the code is built: [docs/dev/how-it-works.md](docs/dev/how-it-works.md).

## Licence

Released under the GNU Affero General Public License, version 3 or any later version (`AGPL-3.0-or-later`, see `LICENSE` and [ADR-0008](docs/adr/0008-released-under-agpl.md)). Copyright (c) 2026 Nik.

- **Covered**: the code, the tests, the documentation and the ADRs.
- **Not covered**: the skills in `.claude/skills/`, which keep their own licences, and the Stores' names and data, including the recorded answers in `test/recordings/`.
- **Contributions** come in under the same licence, with no contributor agreement.
- If you change the app and let others use it over a network, offer them your changed source. The More page links to it; set `SOURCE_URL` to its address.
