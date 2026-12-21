# Development

How to set up, run and test the code, and what CI checks. How the code is built is in [how-it-works.md](how-it-works.md); the rules a change follows are in [CODING_STANDARDS.md](../../CODING_STANDARDS.md); the terms are in [GLOSSARY.md](../../GLOSSARY.md); the decisions are in [docs/adr/](../adr/). Before you start on anything bigger than a fix, read [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Set up

You need Node.js 24.7 or later (`engines` in `package.json`) and git. Node runs the TypeScript directly, so there is no build step, and SQLite is Node's built-in `node:sqlite`, so nothing native compiles.

```sh
git clone https://github.com/yendenikhil/nl-shopping-assist-mk1.git
cd nl-shopping-assist-mk1
npm install
```

## Run it

```sh
npm run dev
```

This serves the API and the phone frontend on <http://localhost:3000> and restarts when a source file changes. The database is `data/shopping.db` (git-ignored) and is created on first start. Until an Owner exists, every start writes a setup code to the terminal; the page at `/` asks for it and makes the first Owner. Settings you may want: `PORT` (3000), `HOST` (`0.0.0.0`), `DATABASE_PATH` (`data/shopping.db`). Use another `DATABASE_PATH` to keep a scratch database apart from one you care about.

A new installation asks no Store anything until its Owner has chosen the Stores to read. The Catalogue starts empty; `npm run refresh:catalogue -- <store>|all` fills it with real requests to the Stores, one at a time, so use it sparingly while developing (the Stores' answers are what the tests' recordings are for).

Other scripts, all in `package.json`: `npm start` (no watch), `npm run fetch:offers`, `npm run check:connectors`, `npm run reset:link` (see [install.md](../guide/install.md)) and `npm run refresh:catalogue`; the commands run once by hand and exit.

## Test

```sh
npm run check              # typecheck + the whole suite: what must pass
npm run typecheck          # tsc --noEmit
npm test                   # the suite once
npm run test:watch         # re-run on change
npx vitest run test/features/list/list-options.test.ts   # one file
```

Tests never touch the network. There are two seams (`CODING_STANDARDS.md`, rule 13; details in [how-it-works.md](how-it-works.md#writing-tests)):

- **Seam 1**, the HTTP API through `createTestApp()` in `test/support/test-app.ts`, with a fake price source and a fake clock. This is the default for a feature.
- **Seam 2**, parsers and Connectors on **recordings** in `test/recordings/`: real answers from a Store, saved as files and read with `readRecording(fileName)`. A parser test gives the recorded text to a pure function and checks what comes out; a Connector test gives its `PoliteHttp` a fake `fetch` that answers with recordings.

A recording is a real answer saved to a file, trimmed to a few products, with nothing personal in it. When a Store changes its answer, save the new answer next to the old one, make the parser read it, and keep the old test if the old shape can still occur. `test/doc-links.test.ts` fails when a relative link in the README or under `docs/` does not resolve, and `test/features/updates/notices.test.ts` validates `notices.json`.

## CI

Two workflows are in `.github/workflows/`:

- **CI** (`ci.yml`) runs on every pull request and on pushes to `main`: Node 24, `npm ci`, `npm run check`. It is the same command you run locally.
- **Release** (`release.yml`) runs only when a `vX.Y.Z` or `vX.Y.Z-rc.N` tag is pushed, never for a push to `main`. Its image build runs the full suite again (the `check` stage of the `Dockerfile`; `docker build --target check .` does the same on your machine). See [releasing.md](releasing.md).

## Scheduled jobs

One scheduler, `src/scheduler/run-scheduler.ts`, is started by the server in its own process (`npm run dev` has it too). It runs the daily jobs (`src/scheduler/daily-jobs.ts`) and the weekly Catalogue refresh (`src/scheduler/weekly-refresh.ts`). Times are Europe/Amsterdam, summer time included.

Each installation draws its own times once, at random, and keeps them in `timetable.json` next to the database (delete it to draw again), so that installations do not all ask the Stores at the same moment (ADR-0010). The daily jobs fall between 06:00 and 09:00, the health check first; the weekly refresh starts on one night of the week between 00:00 and 05:00. The scheduler prints them when it starts.

| Job | If it fails |
|---|---|
| Connector health check (`check-connectors.ts`), first | not retried: a Store that is down is not asked again and again |
| Offer fetch (`fetch-offers.ts`), after the health check | retried every 20 min, 4 tries a day |

The scheduler checks once a minute and runs each due job as its own process, one at a time. It records each day's runs in `scheduler.json` next to the database, so a restart neither repeats a run nor loses one, and a daily job missed while the machine was off is caught up when it is back. The jobs and the server share the SQLite file (WAL mode, 30 s busy timeout); a `transaction()` takes the write lock when it starts, so it waits for another process's write instead of failing.

### Weekly Catalogue refresh

On its night of the week each Store is refreshed from the Store itself, one after another.

- **Machine off.** A run that did not begin within the hour after its start was missed. It is made at the next start, whatever the day. The run after it is on the usual night again. A run that did begin goes on to every Store, however long the ones before take.
- **A network failure** is tried again 20 minutes later, at most 3 times that night (until 06:00), for that Store only. After that it waits for the next night.
- **A block**, or any other failure (a refused answer, say), is not retried before the next Friday.
- **A Store with no Listings** (a new install) is filled at once, whatever the time, with the same 3 retries. Jumbo is left out until the Catalogue has Jumbo Listings, as its refresh only re-prices those.
- **One Store failing** does not stop the Stores after it.
- **A restart** neither repeats nor loses a run: `scheduler.json` holds when each was started. A refresh cut off midway has written nothing; it is started again 20 minutes later if it is still before 04:00, otherwise at the next 03:00, as are the Stores the run had not come to. No Store is started more than 4 times a day.
- **A Store being refreshed** by hand is left alone until that run is done.

## Contributions

A contribution comes in under the project's licence (AGPL-3.0-or-later, [ADR-0008](../adr/0008-released-under-agpl.md)), with no contributor agreement.

## When you change behaviour

A change that alters what a guide describes updates the guide in the same pull request (`CODING_STANDARDS.md`, rule 23). To add a Store, see [adding-a-store.md](adding-a-store.md).
