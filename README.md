# NL Shopping Assist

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
git clone https://github.com/yendenikhil/nl-shopping-assist-mk1.git && cd nl-shopping-assist-mk1
./deploy/install.sh          # first install
git pull && ./deploy/install.sh   # every update
```

`deploy/install.sh` checks Node (22.18+), runs `npm ci` and `npm run check` (`--skip-tests` skips the checks), and installs the units in `deploy/systemd/` into `/etc/systemd/system` for this checkout, this user and this `node` (so nvm works): the server (`nl-shopping-assist.service`) and the scheduler of the daily jobs and the weekly Catalogue refresh (`nl-shopping-assist-scheduler.service`), both restarted on failure and started at boot. Older installs had three timers for the jobs; the script removes them. An update first stops the scheduled jobs (they run from the checkout, so the new version of one would migrate the database) and backs up the database (see Backups); if the backup fails, it stops there. It then restarts the server, waits until it answers, restarts the scheduler and runs the first Catalogue refresh (see First refresh after an update). Settings go in `/etc/nl-shopping-assist.env` (`PORT`, `HOST`, `DATABASE_PATH`), which both read. The script writes it on the first run and never overwrites it. The database in `data/` is never overwritten. `--dry-run` prints the units and commands without installing anything. After a Node upgrade, run the script again so the units point at the new `node`.

### Install with Docker

On a machine with Docker and Compose v2, from a checkout:

```sh
git clone https://github.com/yendenikhil/nl-shopping-assist-mk1.git && cd nl-shopping-assist-mk1
./deploy/docker-install.sh          # first install
git pull && ./deploy/docker-install.sh   # every update
```

The script runs the typecheck and tests in a build stage (`docker build --target check`, skip with `--skip-tests`), builds the image (`Dockerfile`, `node:24-slim`), backs up the database (see Backups; if that fails, it stops and the old version keeps running), starts `compose.yaml`: the `app` service and the `scheduler` service (the daily jobs and the weekly Catalogue refresh), from the same image, and runs the first Catalogue refresh (see First refresh after an update). The database is in the Docker volume `nl-shopping-assist_data` and survives every update. The image is built on the machine that runs it, so it is native there (an amd64 VM gets an amd64 image, whatever the development machine is). `--dry-run` prints the commands.

Settings: a `.env` file next to `compose.yaml`, read by Compose: `HOST_PORT` (3000) and `BIND_ADDRESS` (`0.0.0.0`). The app has no login (ADR-0003), and Docker's published ports bypass `ufw`, so set `BIND_ADDRESS` to the machine's Tailscale IP to keep it on the tailnet. Logs: `docker compose logs -f app scheduler`. A job by hand: `docker compose exec app node src/cli/fetch-offers.ts`.

### First refresh after an update

Both scripts end by running `refresh-catalogue.ts never-refreshed`: the first Catalogue refresh of every Store that has never had a successful one, so the app does not keep old prices until Friday. It takes about 25 minutes, mostly Jumbo, and the app can be used meanwhile. Each Store is printed as it finishes. One that fails is named with its reason, keeps its old prices and does not stop the update; the scheduler tries it again. Running the update again refreshes only the Stores still without one, so after a block, wait for the scheduler rather than running the update again. If the update is cut off during the refresh, run it again (or leave it to Friday). On a new install the scheduler fills the empty Stores at the same moment: only one of the two asks a Store, and the update waits for the other and says how it went.

### Backups

Every run of either script backs up the database before the new version can migrate it, and prints where. A backup is one consistent file, `backups/shopping-<time in UTC>.db` beside the database (`data/backups/`, under Docker in the volume), made by `node src/cli/backup.ts`, which is also safe to run by hand while the app is running. Nothing deletes old backups. To copy them off a Docker install: `docker compose cp app:/app/data/backups ./backups`.

**Restoring** puts the database back as it was; what changed since the backup is lost. Stop the app first, and remove the `-wal` and `-shm` files: they belong to the database being replaced.

**Rolling back to the previous version.** An older version cannot run on a database a newer one has migrated, so restore the backup made by the update *and* check out the version from before it, in one go: starting the new version on the restored database migrates it again. `git reflog` shows the commit you were on before `git pull`. Note these commands first: the older version's README may not have them.

Under systemd:

```sh
sudo systemctl stop nl-shopping-assist nl-shopping-assist-scheduler
ls data/backups                        # pick the one the update printed
cp data/backups/<backup>.db data/shopping.db
rm -f data/shopping.db-wal data/shopping.db-shm
git checkout <commit>                  # rolling back only
./deploy/install.sh                    # rolling back only; to restore only: sudo systemctl start nl-shopping-assist nl-shopping-assist-scheduler
```

With Docker:

```sh
docker compose stop app scheduler
docker compose run --rm --no-deps app ls data/backups
docker compose run --rm --no-deps app sh -c 'cp data/backups/<backup>.db data/shopping.db && rm -f data/shopping.db-wal data/shopping.db-shm'
git checkout <commit>                  # rolling back only
./deploy/docker-install.sh             # rolling back only; to restore only: docker compose up -d
```

`git checkout main` returns to the newest version later. Under systemd, use the `DATABASE_PATH` of `/etc/nl-shopping-assist.env` if it is not `data/shopping.db`.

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

## Stack

- **Backend**: TypeScript on Node, [Hono](https://hono.dev) for HTTP (`@hono/node-server`).
- **Database**: SQLite through `node:sqlite` (`DatabaseSync`, synchronous).
- **Frontend**: static HTML, CSS and plain ES modules in `public/`, with no framework and no build. It is mobile first (`CODING_STANDARDS.md`). There are no frontend tests in mk1.
- **Tests**: Vitest.

### Frontend: mobile first

The phone layout is the base and wider screens are the enhancement; the rules every page follows are in `CODING_STANDARDS.md` (Frontend: mobile first).

TypeScript runs through Node's type stripping, so source files must only use erasable syntax: no `enum`, no `namespace`, no constructor parameter properties. Import local files with their `.ts` extension. `tsconfig.json` enforces both rules.

## Layout

```
deploy/install.sh           install or update under systemd; deploy/docker-install.sh: under Docker (Dockerfile, compose.yaml)
deploy/systemd/             units: the server and the scheduler of the daily jobs and the weekly refresh
migrations/                 one .sql file per schema change (see Migrations)
public/                     frontend: index.html (search), list.html, trip.html, offers.html, review.html, linked.html, settings.html, more.html (phone: Review, Linked, Settings), styles.css, <page>.js per page, banner.js (every page), loyalty-card.js (shared labels)
src/
  server.ts                 entry point: real deps, serves /api and public/
  app.ts                    createApp(deps): mounts each feature router
  config.ts                 env settings + productionDeps()
  deps.ts                   AppDeps: { db, clock, priceSources, priceCheckTimeoutMs?, sleep? } (the last two only let tests shorten waits)
  clock.ts                  Clock interface, systemClock, FakeClock
  stores.ts                 the Store codes in scope, and the order Stores are shown in
  db/                       openDatabase(), transaction(), migration runner, the backup
  price-sources/
    price-source.ts         THE price source interface, the Offer model, Connector, PriceSources, block and network errors
    store-answers.ts        tells a block from a network error in a Store's answer
    polite-http.ts          the only HTTP client a Connector uses (one at a time, >= 1 s apart)
    ah/                     AH Connector: ah-parser.ts (pure) + ah-connector.ts (HTTP)
    dirk/                   Dirk Connector: dirk-parser.ts (pure) + dirk-connector.ts (HTTP)
    jumbo/                  Jumbo Connector: jumbo-parser.ts (pure) + jumbo-connector.ts (HTTP)
    vomar/                  Vomar Connector: vomar-parser.ts (pure) + vomar-connector.ts (HTTP)
  features/<area>/          one folder per feature area (catalogue, list, matching, …)
    routes.ts               <area>Routes(deps): Hono router
    *.ts                    the feature's logic and persistence
  cli/                      one-off commands (refresh-catalogue.ts, fetch-offers.ts, check-connectors.ts, backup.ts) and scheduler.ts (runs the daily jobs and the weekly refresh)
  scheduler/                the daily jobs, the weekly Catalogue refresh, and when they are due (pure)
test/
  support/                  test-app.ts, fake-price-source.ts, recordings.ts
  recordings/               recorded real responses (Seam 2)
  features/<area>/          API tests (Seam 1), mirroring src/features
  price-sources/            parser and Connector tests (Seam 2)
```

### Adding a feature area

1. Create `src/features/<area>/routes.ts` exporting `<area>Routes(deps: AppDeps): Hono`, and keep its logic in sibling files.
2. Mount it with one line in `src/app.ts`: `app.route('/api', <area>Routes(deps));`.
3. If it needs tables, add a migration file.
4. If it needs a page, add `public/<page>.html` and `public/<page>.js`, and add a link to the `<nav>` in each page: a daily page is a bottom-bar tab (at most five), anything else is `nav-secondary` and also a row on `more.html` (see `CODING_STANDARDS.md`, Frontend: mobile first).
5. Put its tests in `test/features/<area>/`.

Read other areas' data through their modules (for example `src/features/catalogue/listings.ts`), not with raw SQL against their tables.

Known exceptions, left on purpose: Matching and the catalogue are one tight pair around `listings.product_id` and the `products` table, so they import each other (`catalogue/catalogue-refresh.ts` runs Matching after its writes; `matching/products.ts` and `review-queue.ts` read `listings` joined to `products` and `matches`, and `catalogue/products.ts` reads `products` for `good_key`). Matching only writes a Listing's Product through `setListingProduct`. Offers, Watches and Trips also form a loop (`offers` → `watches` → `trips` → `offers`) through the daily fetch, which reads the Products on the List (its Watches). Splitting these needs a decision about who owns `products`.

### Migrations

These are plain SQL files in `migrations/`, named `YYYYMMDDHHMM_<slug>.sql` (e.g. `202612080900_stores-and-listings.sql`). At startup, `openDatabase()` applies every file not yet recorded in `schema_migrations`, in file-name order, each in its own transaction. Files are tracked by name, so tickets built in parallel can each add one without conflict, and a file that sorts before one already applied still runs. To keep that safe:

- Use the current time in the name, plus a slug specific to your ticket.
- The name is the key. Never rename a merged migration, even though a few carry a date that was in the future when merged (`202612100015`, `202612100100`, `202612100400`) and some share a timestamp (`202612090010`, `202612091200`): a renamed file would look new and run again. `test/migrations.test.ts` checks the name format and that every applied name is recorded. A new migration is named with the real current time; if that sorts before an already merged one, that is fine as long as it only depends on tables that already exist.
- Never edit a migration after it has been merged. Add a new one instead.
- Only depend on tables from migrations that are already merged, not on another in-flight ticket's migration.

## The price source interface

`src/price-sources/price-source.ts`. Every Store Connector implements `PriceSource`:

| method | meaning |
|---|---|
| `search(query)` | free-text search at the source |
| `fetchListings(refs?)` | current Listings for those `{ store, storeListingId }` refs. With no refs a Connector returns none |
| `fetchOffers(refs?)` | Offers running now for those refs. With no refs, whatever Offers the source can list on its own (a Store folder) |
| `healthCheck()` | one cheap real request: `{ ok: true }` or `{ ok: false, error }` |
| `fetchRange?(known)` | a `Connector` only, and optional: the Store's whole range, for the Catalogue refresh. `known` is every Listing of the Store the catalogue has, for a Store that cannot list everything. A Listing left out counts as no longer sold, unless its id is passed to the second argument, `soldWithoutPrice` (AH). Complete, or it throws |

**Block or network error.** A Connector's failure says which it was, because only a network error is worth retrying: `StoreBlockedError` (403, 429, a challenge or block page whatever its status, an answer without the data that is certainly there) or `StoreNetworkError` (no complete answer, or HTTP 5xx). Anything else is a plain `Error`. `PoliteHttp` throws `StoreNetworkError` itself; `store-answers.ts` has `statusError` and `parseStoreJson` for the rest.

The app receives its sources as `deps.priceSources`: `{ connectors }` (`PriceSources` in the same file). A `Connector` is a `PriceSource` with a `store`; add yours to `connectors` in `productionDeps()` (`src/config.ts`). Nothing outside `src/price-sources/` and `src/config.ts` imports a concrete source. Prices are integer euro cents throughout. Offers and Connectors: see the Offers and Connectors sections.

## The clock

Read time only through `deps.clock.now()`. `src/clock.ts` is the only file allowed to touch the system time, and `test/clock-guard.test.ts` fails if any other file calls `Date.now()`, `new Date()`, or SQL `CURRENT_TIMESTAMP`/`'now'`. Store timestamps as ISO 8601 strings.

## Writing tests

There are two seams (spec, Testing Decisions). Test behaviour a shopper would recognise, not tables or internal calls.

**Seam 1, the HTTP API (the default).** `createTestApp()` builds the real app on a fresh in-memory SQLite database. Only the price sources (`FakeConnector`s) and the clock (a `FakeClock`) are substituted.

```ts
import { expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

it('updates a Listing with the next day\'s price', async () => {
  const api = createTestApp({
    now: '2026-12-08T06:30:00Z',                       // injected clock start
    listings: [aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 355 })],
  });
  await api.refreshCatalogue();                        // a Catalogue refresh brings `listings`

  api.clock.set('2026-12-09T06:30:00Z');               // or api.clock.advanceDays(1)
  api.range.listings = [aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 329 })];
  await api.refreshCatalogue();

  const res = await api.get('/api/search?q=botergoud');
  expect(res.body.results).toEqual([expect.objectContaining({ priceCents: 329 })]);
});
```

- `api.get/post/put/patch/delete(path, body?)` returns `{ status, body }` with the JSON already parsed.
- `api.refreshCatalogue()` is how a test gets Listings into the Catalogue: a Catalogue refresh of every Store that `api.range.listings` (the `listings` option) has Listings of, through stand-in Connectors, so the app's own `connectors` are not asked. It throws when a refresh is refused, so a Store that drops a product keeps its range's size: `dropping(range, ...gone)`. A refresh under test itself goes through a Connector of your own: `new FakeConnector('vomar').serveRange([...])` and `POST /api/catalogue/refresh/vomar`, with `failWith = new Error(...)` to simulate an outage.
- `aListing({ name, ...overrides })` fills in defaults, so a test only spells out what it cares about. `anOffer(listing, { mechanism, ...overrides })` does the same for an Offer (running 2026-12-07..13 on the AH, by default). `aFolderOffer({ name, storeListingId?, ... })` builds an Offer folder entry, and `new FakeConnector(...).serveFolder([...])` gives the fake an Offer folder (`folder`, `folderFailWith` to change it); `fakeAhFolder()` (`test/support/fake-ah-folder.ts`) is a real `AhConnector` over the folder recordings.
- Store Connectors: `createTestApp({ connectors: [new FakeConnector('ah', listings, offers)] })`. `requestedRefs` shows which Listings it was asked about. See `test/features/offers/` and `test/features/trips/effective-price.test.ts`.
- For a few real names from every Store, pass `listings: JSON.parse(readRecording('catalogue-sample.json'))` (144 Listings).

**Seam 2, Connectors and parsers.** Raw recorded response in, Listings and Offers out (see `test/price-sources/jumbo-parser.test.ts`, `ah-parser.test.ts`). Put recordings in `test/recordings/` and load them with `readRecording(fileName)`. A Connector's HTTP behaviour (token, batching, spacing) is tested by giving its `PoliteHttp` a fake `fetch` that answers with recordings, plus a `FakeClock` and a `sleep` that advances it (`test/price-sources/ah-connector.test.ts`). Tests never touch the network.

## Search

`GET /api/search?q=…` searches the names of every Store's Listings, which covers brands because the brand starts the name. Matching ignores case, accents and punctuation (`calve` finds `Calvé`, `coca-cola` finds `Coca cola`). Every query word must match a word in the name: exactly, as the start of a word, inside a word, or with one typo (two for words of 8 or more letters; not within the first three letters). Results are ranked by match quality, then shorter name, then price, and capped at 50.

The response is `{ results, products }`. `results` is the ranked Listings. `products` groups the same Listings by Product, in the order each Product first ranks: `[{ productId, name, listings }]`. Each group holds **all** of that Product's Listings, cheapest first, including Listings at other Stores whose names did not match the query (Vomar's `Campina halfv. melk` appears when you search `halfvolle`). A Store brand Listing is a group of its own with `productId: null`. The search page shows these groups.

**Live or catalogue price (#41).** Each Listing carries `liveAt`: when a Store's Connector fetched its current price, or null for a Catalogue price (from a Catalogue refresh). The search page shows "live 12:59" or "catalogue 09:27" under the price. Validation only refreshes the List's Products, so other results stay at the catalogue price until "Check live prices" calls `POST /api/listings/refresh { listingIds }` (1–50 ids; returns `{ listings }`; best effort like Validation). A Catalogue refresh is the Store's own price too and replaces a live one fetched before it (`listings.refreshed_at`, `listings.live_at`), so `liveAt` is null again.

**Questions in search (#43).** The response also has `matches`: the pending Matches of the Listings shown (the Listing in question, or its Product is the candidate), highest score first, at most 10. The search page lists them under "Same product?" with links and Same product / Different, so the shopper reviews what they search for instead of the whole queue.

**Same item (#40).** Tick two results from different Stores and tap "Same item": `POST /api/matches/link { listingId, otherListingId }` merges the other Listing's Product into this one's (all its Listings), records a confirmed Match, and returns `{ productId, listings }`. 409 when both Products already sell at one Store or either is a Store brand item; 404 for an unknown Listing.

**One linking tool (#61).** The List page's add-search has the same tool as the Search tab: every Store's result under a candidate Product has a tick box and a link to its Store page, and ticking two at different Stores shows the "Same item" bar. Linking changes only Products' Listings; Items refer to Listings, so other Items on the List are untouched. `GET /api/list/items/:id/same-item-candidates?q=…` feeds "+ same item at another Store": `{ candidates }`, Listings (with `url`) of Products that sell at none of the Stores the Item's Product sells at, so not linked yet, not its own Store, and linking cannot clash; never Store brand Listings; 404 for an unknown Item, 400 for a Store brand Item.

## Pack size and Unit price

Every Listing the API returns carries `packSize` (`{ amount, unit: 'g' | 'ml' | 'piece', text }`, the total with multipacks multiplied out), `unitPrice` (`{ cents, per: 'kg' | 'l' | 'piece' }`) and `comparable`. Both are computed when a Listing is read (`src/features/catalogue/pack-size.ts`, `listingPackSize`), not stored, so improving the parser needs no migration.

- Reads g/kg/ml/cl/l and stuks in the spellings the Stores use (`gr.`, `GRM`, `KILO`, `Mililiters`, `lt`, `ST`, `330GR`…), Dutch decimal commas, nested multipacks (`4 x 6 x 330 ml`) and packaging notes (`• Zonder doos`, `- met doos`).
- An empty size string falls back to a size at the very end of the name (Jumbo: `… Roomboter 250 g`).
- If the name's size and the size string are both mass, or both volume, and they disagree (Jumbo's `8 x 1.5 liter` case named `… 1,5 L`), the Pack size is unknown.
- Anything else (`per stuk`, `ca. 500 g`, `los per kilo`, `2 pers | 30 min`, `20 wasbeurten`, `. CL`, empty) gives `packSize: null`, `unitPrice: null`, `comparable: false`. The Listing still appears in search, marked "not comparable".
- A refresh or Price check that brings no size string for a Listing the catalogue has keeps the one it had, so its Pack size is not lost (`upsertListing`).

## Products and Matching

Code: `src/features/matching/`. Decisions: ADR-0002 (auto-link only on identical Pack size and attributes) and ADR-0004 (fuzzy only, no LLM).

### The model

| thing | stored as | meaning |
|---|---|---|
| Product | `products` row (`brand`, `good_key`) | one exact good in one Pack size. Its Pack size, attributes and prices come from its Listings |
| Listing → Product | `listings.product_id` | every Listing belongs to exactly one Product, with **at most one Listing per Store**. `NULL` only for Store brand Listings (`isStoreBrand`, `src/features/catalogue/store-brand.ts`), which are never matched |
| Match | `matches` row (`listing_id`, `product_id`, `status`, `score`, `differences`) | the evidence for, or a decision about, one Listing belonging to one Product |

Every Listing that is not a Store brand Listing gets a Product, even when no other Store sells it (a Product with one Listing). So `listing.productId` is always set for a Product the shopper can choose. Every Listing the API returns carries `productId`.

Match `status`:
- `auto`: linked by Matching. The Listing's `product_id` is that Product.
- `pending`: the Matcher's best candidate scored at least `REVIEW_THRESHOLD` (0.6) but could not be auto-linked: the score was below `AUTO_LINK_THRESHOLD` (0.9), or the Pack size or attributes differ, or one is unknown, or either name has a word the other lacks (a flavour or variant: the `words` difference). The Listing keeps its own Product. `differences` (JSON) says why: `[{ kind: 'packSize', listing, candidate } | { kind: 'attributes', listing, candidate } | { kind: 'words', listing, candidate } | { kind: 'ean' }]`.
- `confirmed` / `rejected`: the user's remembered decision. Matching never proposes a rejected (Listing, Product) pair again.

### The review queue

Page: `public/review.html` (nav "Review"). Code: `src/features/matching/review-queue.ts`.

| request | does |
|---|---|
| `GET /api/matches/review?limit=20&offset=0` | `{ total, limit, offset, matches }`, one page (limit 1–100, default 20; 400 otherwise). Matches touching a Product on the List (chosen or fallback) come first, then by score, highest first. `&scope=list` keeps only those; `&scope=mine` keeps Matches touching a Product the shopper uses: on the List, or bought (a ticked Trip Item). The Review page and its nav badge use `mine` only (#43) |
| `POST /api/matches/:id/confirm` | the Listing joins the candidate Product; its old Product is deleted if no Listing is left on it (cascading that Product's Matches). Returns `{ id, status: 'confirmed', listingId, productId, decidedAt }` |
| `POST /api/matches/:id/reject` | remembers the pair as `rejected`. Same response shape |

Both decisions answer 404 for an unknown Match and 409 for one already decided, or (confirm) when the candidate Product meanwhile has a Listing at the Listing's Store. A queued Match is `{ id, score, differences, listing, candidate: { productId, listings }, onList }`. A pending Match whose candidate Product already has a Listing at that Store, or that the Listing already belongs to, is no longer a question: it is left out of the queue and `total`.

A rejected pair is never asked again: the Listing keeps its own Product, so later refreshes do not re-match it, and `matchUnmatchedListings` skips rejected pairs anyway.

**Upsize suggestions.** Products with the same `good_key` (brand + name words + attributes, without the Pack size) are the same good in different Pack sizes. For example, Calvé Pindakaas 350 g and 650 g share one `good_key`. `otherPackSizeListings(db, productId)` in `src/features/catalogue/products.ts` returns their Listings that are sold now (see Validation and Trips, Suggestions).

**For Validation (#16).** A Product's Listings across Stores are `findListingsOfProducts(db, [productId])` in `src/features/catalogue/listings.ts`. A List Item stores a Listing id, so its Product is `listing.productId`.

### The Linked tab

Page: `public/linked.html` (nav "Linked"). Code: `src/features/matching/linked.ts`. Lists the Products sold at 2 or more Stores that are on the List (chosen or fallback) or were bought before (a ticked purchase in a closed Trip), with each Store's Listing, Store link and price. Automatic and confirmed links both show, since a wrong automatic link is the one most worth catching.

| request | does |
|---|---|
| `GET /api/matches/linked` | `{ products: [{ productId, onList, boughtBefore, listings }] }` |
| `POST /api/matches/unlink` | "Not the same": `{ listingId }` leaves its Product and becomes a Product of its own; the pair is recorded as a `rejected` Match, so Matching never links it again. Returns `{ productId, listings }`. 404 unknown Listing, 409 when it is alone on its Product |

### When matching runs

At the end of each Catalogue refresh, in the same transaction (`matchUnmatchedListings`, `src/features/matching/products.ts`). Only Listings without a Product are considered. A Listing keeps its Product on later refreshes, even if its name changes. A new Listing is compared only with Products of the same brand that have no Listing at its Store yet:
1. If both have an EAN and they are equal, it joins that Product. Listings with different EANs are never auto-linked. `SourceListing.ean` is optional.
2. Otherwise, if the best-scoring candidate passes `isAutoLink`, it joins that Product (an `auto` Match).
3. Otherwise it founds a new Product. A `pending` Match is recorded when the best candidate scored at least 0.6.

A Listing must agree with **every** Listing already on the Product: the lowest score counts, and so does any difference. On a full Catalogue of 63k Listings (measured on Checkjebon's, before #80), matching takes about 5 s. It auto-links about 3,700 Listings, giving about 3,100 Products sold at more than one Store, and queues about 6,800 pending Matches.

### The Matcher

`Matcher` (`src/features/matching/matcher.ts`) is the narrow interface an LLM-backed Matcher could implement later (ADR-0004):
- `read(listing)` returns `{ brand, attributes, goodKey }`, or `null` for a Store brand Listing.
- `compare(listing, candidate)` returns `{ score, differences }`.

The ADR-0002 rule is not part of any Matcher. It is `isAutoLink(verdict)`: `score >= 0.9` and no differences.

`fuzzyMatcher` (`fuzzy-matcher.ts`) reads a name in these steps:
- It drops sizes in the name (`250g`, `250 gram`, `6 x 330 ml`) and filler words (`pak`, `fles`, `tray`).
- It expands receipt abbreviations (`halfv` → `halfvolle`).
- It ignores accents, case, punctuation and word order.
- It takes the first word as the brand.
- It extracts attributes: bio, gezouten / ongezouten / licht gezouten, vol / halfvol / mager, any `N%` (fat %), light, zero, suikervrij, minder zout / suiker, lactose-, gluten- and cafeïnevrij, plat / bruisend, zonder fluoride.

The score is 0.25 × same brand, plus 0.5 × name-word similarity, plus 0.25 × identical Pack size. Name-word similarity is Dice over words. A one-letter typo, or a truncated **last** word, counts as nearly equal. When both names have words the other lacks (`latte caramel` / `latte macchiato`), the similarity is multiplied by 0.8. Extend the attribute and abbreviation tables when real names need them.

Known limits:
- Own labels with no brand in the name cannot be recognised, so they are matched like branded goods. They seldom pass, because their first word is not a brand.
- A name with a word the other lacks, on either side (`Optimel Griekse Yoghurt Vanille` / `… Vanille Stevia`, `Coca-Cola Zero` / `… Zero Cherry`), is never auto-linked: it goes to review with a `words` difference. Filler words, sizes and a truncated last word do not count.
- Jumbo names like `… 1L Pak` with an empty size string have no Pack size, so they are never auto-linked.

## Catalogue refresh

A Store's whole range and current prices, from the Store itself (GLOSSARY, spec #72), each Store on its own: `refreshCatalogue(deps, store)` in `src/features/catalogue/catalogue-refresh.ts`. AH, Vomar, Dirk and Jumbo have a `fetchRange`; Jumbo's is its known Listings only (see Jumbo Connector). The scheduler does it weekly (see Scheduled jobs). By hand:

```sh
npm run refresh:catalogue -- vomar   # or ah, dirk or jumbo; prints "vomar: 6389 Listings, … new, … updated"
npm run refresh:catalogue -- all     # every Store, one after another, a line for each
npm run refresh:catalogue -- never-refreshed   # only Stores without a successful refresh, as an update does
```

or `POST /api/catalogue/refresh/:store`, which returns `{ store, listings, created, updated }`, 400 for a Store that cannot be refreshed, and 502 `{ error, kind }` when it fails (`kind`: `blocked`, `network` or `other`; the command exits with code 1). Every Store, or only those never refreshed, is for the command alone (`all`, `never-refreshed`): one failing does not stop the rest, and `never-refreshed` waits for a Store another run is refreshing and reports how that run went.

- **One run per Store at a time**, across the server, the scheduler and the update script (`refresh-lock.ts`: an exclusive lock on `<database>.refresh-<store>.lock`, which goes with its process, so a killed run leaves nothing to clear up). A second run is refused (409; `skipped` when refreshing every Store). Do not delete those files while the app runs.

- **Jumbo** is refreshed only once the Catalogue has Jumbo Listings: its range may not be crawled, so a refresh re-prices known Listings and there is nothing to start from.

- **All or nothing.** Nothing is written until the whole answer is in; then everything is written in one transaction: the Listings (a Listing the catalogue has keeps its id, Product and Matches), one Price history point each, Matching of the new ones, and the record of the refresh.
- **Refused answers.** An empty answer, or one with fewer than 80% of the Listings of the Store's last successful refresh, fails the refresh. A Store's first refresh has no such limit.
- **Records.** Every attempt is kept in `catalogue_refreshes` (`refresh-log.ts`): when, and the count or the error and its kind. `GET /api/catalogue/refreshes` returns `{ refreshes: [{ store, lastSuccess: { at, listings } | null, lastAttempt: { at, error, kind } | null }] }`.
- A failure sets the Store's "Connector broken", a success clears it.
- **Sold now** (`isSoldNow` in `src/features/catalogue/products.ts`). A Listing is sold now when it was in its Store's last successful refresh or has been seen since. One AH still sells but returns without a price counts as in it (`listings.unpriced_at`): it keeps its last price and that price's date, so it goes stale after 14 days, and gets no Price history point. One left out keeps its Price history and Matches, and is offered again once it returns. What is not sold is not found by search or autocomplete and cannot be added to the List. All Listings of a Store never refreshed count as sold, except, on an install that used Checkjebon, those its last import had left out and nothing has seen since (`listings.dropped_by_import`). Retired Listings are never sold.
- **Price history.** One point per Listing per day, the calendar day in Europe/Amsterdam by the injected clock; a second price on the same day replaces that day's point. `GET /api/listings/:id/price-history` returns `{ points: [{ date: 'YYYY-MM-DD', priceCents }] }`, oldest first (`price-history.ts`). A point means "the price seen on that day", not "the price changed that day".
- **First refresh of AH, Dirk or Vomar: old Price history is deleted.** The prices an older install got from Checkjebon for these stood still for months (ADR-0007), so their history would make real prices look On Offer. The update marks the points of every Listing of these Stores that no Connector had fetched live by then (`price_history.frozen`), and the Store's first successful refresh deletes them in the same transaction. A Listing fetched live before the update keeps all of its history; points recorded after the update always stay. **This cannot be undone without a backup of the database** (the owner agreed to it, #75). Jumbo's history is kept.

### Catalogue freshness

`GET /api/catalogue/status`: `{ storesWithOldPrices: [{ store: { code, name }, refreshedAt }] }` (`catalogue-freshness.ts`): the Stores whose last successful refresh is more than 8 days old (`PRICES_OLD_AFTER_DAYS`), and those never refreshed (`refreshedAt: null`; Jumbo on a new install). Every page shows them in one line, "Prices may be old: Dirk (last refreshed 5 Dec)" (`public/banner.js`), which goes after the next successful refresh. It is separate from "Connector broken".

A price is dated by when its Store last gave it (`listings.updated_at`), and is stale after 14 days (see Stale prices).

**Before #80** the Catalogue came from Checkjebon's dataset (ADR-0007). The migration `202612192008_remove-checkjebon.sql` drops the record of its imports. A Store whose part of the dataset stood still had its prices dated by when it last changed; the migration moves that date onto those Listings.

## Lidl

Lidl is no longer a Store (#74): it does not publish enough of its range. There is no Connector and nothing is fetched from it. The migration `202612191939_remove-lidl.sql` deletes its Listings, Offers, Matches and Price history, except what a Trip refers to, so a past Trip reads as before. A List Item whose only Listing was at Lidl keeps it, so it loads and can be removed. Such a kept Listing stays in `listings` with its row in `stores`: it is read by id only, and is never searched, compared, matched or refreshed (`STORE_CODES` in `src/stores.ts` does not have it).

## Store brands

A Store brand Listing is a Store's own label (GLOSSARY: Store brand item). It is pinned to its Store, never compared and never matched. Ask `isStoreBrand(store, name)` in `src/features/catalogue/store-brand.ts`; do not re-derive it.

- It is true when the name starts with one of that Store's labels in `STORE_BRAND_LABELS`, as a whole word or phrase, ignoring case: AH `AH …` (covers `AH Biologisch`, `AH Terra`, `AH Excellent`), Jumbo `Jumbo …` / `Jumbo's …`, Dirk `1 de Beste`, `Bio+`, `G'woon`, Vomar `Vomar`, `G'woon`.
- Labels are per Store: `AH …` sold at Jumbo would not count. Add labels to the list as they turn up.
- It cannot see own labels with no brand in the name (`Verse halfvolle melk`). The shopper marks those by hand when adding them to the List (`kind: 'store_brand'`), so for an Item, `kind` is the source of truth, not `isStoreBrand`.
- The Matcher must skip every Listing for which `isStoreBrand` is true.

## Running List

One shared, permanent List, no login (ADR-0003): Items stay on it after they are bought. Page: `public/list.html` (type to get autocomplete and tap to add, tick "Store brand" for an own label the app doesn't recognise, a Picked checkbox per Item and Check all / none, tap an Item's name to swap its variant, "+ fallback" to pick a fallback Product the same way, − / + quantity, × to remove, Clear all to empty the List after an in-page confirm). Code: `src/features/list/`.

| request | does |
|---|---|
| `GET /api/list` | `{ items }`, oldest first, every Item Picked or not |
| `POST /api/list/items` `{ listingId, quantity?, kind? }` | adds the Listing (quantity defaults to 1) as a Picked Item. If it is already on the List (that Listing, or another Store's Listing of the same Product), that Item gets one more instead: its quantity goes up and it is Picked; an Item on the open Trip is not Picked, and the Trip takes the new quantity at once, as for `PATCH`. `kind` defaults to `'store_brand'` when `isStoreBrand` recognises the Listing, otherwise `'product'`; pass `'store_brand'` to mark an unrecognised own label. 201 with the Item; 400 for an unknown Listing, a bad quantity or kind, or `kind: 'product'` on a recognised Store brand Listing |
| `GET /api/list/autocomplete?q=…` | `{ candidates }`: up to 8 candidate Products, one per Product. Each carries its cheapest Listing's fields, `listings` (every Store's Listing, cheapest first) and `previouslyAdded` |
| `GET /api/list/autocomplete/jumbo?q=…` | `{ candidates }`: what Jumbo's own search adds to the above, up to 8, in the same shape (see Autocomplete). A Jumbo that fails gives an empty list, never an error |
| `PATCH /api/list/items/:id` `{ quantity?, fallbackListingId?, picked? }` | at least one. Sets the quantity (whole number 1–99), the fallback Product (`null` clears it) and/or Picked (`true` or `false`). All or nothing: 400 if any part is invalid |
| `POST /api/list/price-check` | "Check prices" on the List (#68): a Price check of every Item's Listings, then the open Trip's unticked part replanned. Returns `{ checkedAt, trip: { id, changedItems } \| null, stores: [{ store: { code, name }, checked, unchecked }] }` (see Check prices on the List) |
| `POST /api/list/items/:id/suggestions/:suggestionId/take` | "Take it" (#66, `takeSuggestion` in `src/features/trips/list-side.ts`): a Price check of the Item's Listings, then a one-Item Validation with the Suggestion accepted: the Item goes on the open Trip (a new draft when none is open, then 201; on a confirmed Trip to the Suggestion's Store, even if that adds a Store list) and is unpicked. Returns `{ store, newStoreList, startedTrip, trip }`. 409 if the Suggestion no longer holds (nothing is added; the prices that Price check fetched stay saved, as after any Price check) or the Item is on the Trip, 404 if it is not on the List |
| `POST /api/list/items/:id/suggestions/:suggestionId/reject` | "No thanks": the lasting rejection of a Suggestion the List makes for the Item, as on the Trip. Returns the Item as `GET /api/list` shows it. Same 404 / 409 |
| `POST /api/list/picked` `{ picked }` | Check all / none: picks (`true`) or unpicks (`false`) every Item on the List. Returns `{ items }`; 400 unless `picked` is a boolean |
| `PUT /api/list/items/:id/product` `{ listingId }` | swaps the Item's Listing for another variant, keeping its quantity. If that variant is already on the List, the two Items combine into that one. Swapping to a recognised Store brand Listing makes it a Store brand item; a Store brand item stays one only when swapped within its own Store. 400 for an unknown Product, 404 if the Item is not on the List |
| `DELETE /api/list/items/:id/rejected-suggestions` | Item settings: forgets the suggestions rejected for the Item, so they can be made again. Returns the Item (404 if not on the List) |
| `DELETE /api/list/items/:id` | takes the Item off the List (204; 404 if not on it) |

An Item is discriminated on `kind`. Both kinds also carry `rejectedSuggestions`: how many suggestions the shopper turned down for it (the List page shows "N suggestions turned down · reset").

- `{ id, kind: 'product', product, fallback, quantity, picked, onTrip, addedAt }`: a chosen Product, compared across Stores. `fallback` is the Product to take if `product` isn't available (e.g. 1 L instead of 1,5 L), or `null`.
- `{ id, kind: 'store_brand', store: { code, name }, listing, quantity, picked, onTrip, addedAt }`: a Store brand item, bought at `store` only. It has no fallback.

`product`, `fallback` and `listing` are each `{ listingId, name, sizeText, packSize, store, priceCents, url }` (plus `offer` on `GET /api/list`, see Offer folders). An Item holds one Store's Listing of its Product; the comparison reaches the Product's other Listings through Matching. A fallback must be a different Listing from the chosen one, and not a Store brand Listing; a Store brand item can't have one (all 400). Swapping an Item to its fallback, or into a Store brand item, drops the fallback.

**Remove** (`DELETE /api/list/items/:id`) and **Clear all** (`DELETE /api/list` -> `{ removed, takenOffTrip }`) delete Items from the List and take the unticked ones off the open Trip; a ticked Item stays on the Trip as a purchase. `GET /api/list/clear-all` -> `{ itemsOnList, itemsLeavingTrip }` feeds the confirm ("Also take N Items off the open Trip?", shown only when N > 0); cancelling calls nothing else, so nothing changes.

Removed Items stay in the `items` table with `removed_at` set, so autocomplete can rank earlier Items first (#12). Other features should read the List through `listItems()` in `src/features/list/running-list.ts`, and switch on `kind` (a Store brand item has no `product`).

**Picked (#51).** Every Item has `picked` (`items.picked`, default true, so a new Item is Picked). The List page shows a checkbox per Item and a Check all / none box. Validation takes only the Picked Items and unpicks them as it puts them on the Trip, so what was just validated is not validated again. An Item on the open Trip (draft or confirmed) has `onTrip: true`: the List shows a cart (a link to the Trip) in place of its checkbox and notes that − and + change it on the Trip, `PATCH` with `picked: true` answers 409, and Check all skips it. It can be Picked again once it is off the Trip. In the UI "pick" means only Picked; choosing a variant or a fallback is worded "choose", and the Search tab's boxes for linking are "ticks".

### Autocomplete

`GET /api/list/autocomplete` runs the same fuzzy search as `/api/search` (no LLM, ADR-0004), groups the Listings by Product, then puts every matching Product that has ever been an Item (on the List now, removed or bought, through any of its Listings) ahead of all others, keeping search order within each group. It returns the top 8 Products. An unbranded description such as `melk bio` gives candidate Products across brands, and the shopper picks one exact variant (brand, bio or not, Pack size) to add. The query is matched against Dutch catalogue names, so `milk` does not find `melk`. A Product that was swapped away no longer counts as added before.

**Live Jumbo search (#82).** Jumbo's range may not be crawled (ADR-0006), so new Jumbo products come in here. The List page shows the local candidates at once; when the typing pauses (600 ms after they show) it also calls `GET /api/list/autocomplete/jumbo` and appends the answer under them, so no row moves; an answer for text that has changed since is dropped. It asks while adding, swapping and choosing a fallback, not for "+ same item" nor for the Item's name that swapping starts with. The server (`jumbo-search.ts`) asks Jumbo's search once, stores every product it answers as a Listing fetched live (price, Price history point), matches the new ones to Products, and returns the Candidates the local search did not show, products new to the catalogue first. A product whose Product is already shown gets a row of its own, with Jumbo's price only. To stay polite it asks nothing for fewer than 3 characters, not again for the same text (ignoring case and spaces) within 10 minutes, and nothing new for an hour after a block. A failure or block marks Jumbo's "Connector broken"; an answer clears it.

## Validation and Trips

Page: `public/trip.html` (the List page's "Validate the picked Items" button opens it; the Trip tab shows the latest Trip; on a confirmed Trip tap a row to tick it off, then "Close Trip"; validating while a Trip is open adds the Picked Items to it, no question). Code: `src/features/trips/`.

| request | does |
|---|---|
| `POST /api/trips` | Validation: runs a Price check (best effort) and adds the Picked Items to the open Trip, then unpicks them. With no Trip open it starts a draft with them (201). With an open draft it adds them to that draft; with an open confirmed Trip it adds them to that Trip, planned and assigned like the Items already there (200, the Trip, still draft or confirmed). Nothing is asked and a body is ignored. 409 if the List is empty, or if no Item is Picked ("Nothing is picked"; the open Trip is unchanged) |
| `GET /api/trips/:id` | the Trip (404 if there is none) |
| `GET /api/trips/latest` | the most recently created Trip (404 before the first Validation) |
| `POST /api/trips/:id/confirm` | freezes the plan and makes the Store lists. 409 if the Trip is not a draft |
| `POST /api/trips/:id/back-to-draft` | (#56) takes a confirmed Trip back to draft: the frozen assignments are released (Store lists empty, `confirmedAt` null) and the Trip is planned again from current prices, like any draft; it can be confirmed again. Accepted and rejected Suggestions, rejected options and excluded Stores are kept. 409 while any Item is ticked ("Untick every Item before going back to draft"), and unless the Trip is confirmed (a draft or closed Trip). The Trip page has a "Back to draft" button on a confirmed Trip; with an Item ticked it asks to untick first |
| `POST /api/trips/:id/items/:itemId/rejections` `{ listingId }` | rejects that option for the Item, for this Trip only, and returns the replanned Trip: the next best option moves up (the fallback Product once every chosen option is gone, "not matched" once nothing is left). 400 if the Listing is not one of the Item's candidate Listings, 404 if the Item is not on the Trip |
| `DELETE /api/trips/:id/items/:itemId/rejections/:listingId` | takes the rejection back |
| `POST /api/trips/:id/excluded-stores` `{ store }` | excludes that Store for this Trip: every Item is recalculated without it. 400 for an unknown Store code |
| `DELETE /api/trips/:id/excluded-stores/:store` | includes the Store again |
| `POST /api/trips/:id/items/:itemId/suggestions/:suggestionId/accept` | takes the suggestion for this Trip only and returns the replanned Trip. 404 unless the draft is making that suggestion for that Item now; 409 if the Trip is not a draft |
| `POST /api/trips/:id/items/:itemId/suggestions/:suggestionId/reject` | remembers the rejection on the Item (for every later Trip too) and returns the Trip. Same 404 / 409 |
| `PATCH /api/trips/:id/items/:itemId` `{ ticked }` | ticks the Item off its Store list (`true`) or unticks it (`false`); returns the Trip. 400 without a boolean `ticked`, 404 if the Item is on none of the Trip's Store lists (not matched Items can't be ticked), 409 unless the Trip is confirmed |
| `POST /api/trips/:id/close` | closes a confirmed Trip after shopping: (#53) every Item stays on the List. Ticked Items are recorded as purchases and unpicked; a quantity put on the List after the tick (raised, or the Product added again) is still to buy, so it stays as the Item's quantity and is Picked; unticked and not matched Items are not purchases and are Picked again, so they come back on the next Trip. Items that were never part of the Trip are not touched. Returns the closed Trip. 409 unless the Trip is confirmed |
| `GET /api/purchases?since=<ISO 8601>` | `{ purchases }`: the ticked Items of closed Trips, newest first, optionally only those ticked at or after `since` (400 if unreadable) |

Rejections and exclusions can only change a draft (409 once confirmed). They belong to that one Trip: the next Validation starts without them.

A Trip is `{ id, status: 'draft' | 'confirmed' | 'closed', createdAt, confirmedAt, closedAt, items, notMatched, storeLists, totalCents, rejectedOptions, excludedStores }`:

- `items`: one per Item that can be bought, `{ itemId, name, quantity, best, reason, options }`. `best` is the assigned option, `reason` is why it went there: `'cheapest'`, `'store_brand'`, `'move_threshold'` (kept at the main Store: a cheaper Trip Store saves less than the move threshold), `'store_cap'` (kept at the main Store: a cheaper Store is beyond the Store cap), `'not_at_main_store'` (at another Trip Store because the main Store does not sell it) or `'cheaper_elsewhere'` (moved to another Trip Store because that saves at least the move threshold), and `options` are all options, best first. Each item also has `suggestions`, `{ id, kind, option, savingsCents }` per open suggestion (see Suggestions), and `acceptedSuggestions`, the ids accepted for this Trip, which `best` already reflects. Both are empty once the Trip is confirmed.
- An option is `{ listingId, store, name, packSize, unitPrice, comparable, priceCents, effectivePriceCents, product: 'chosen' | 'fallback', offer, url, priceAt, stale }`. `priceCents` is the shelf price; `effectivePriceCents` is what the quantity costs with `offer` applied, and `unitPrice` is worked out from it (the Effective price per item over the Pack size), so an Offer the quantity takes lowers it too. `offer` is `{ description, mechanism, validFrom, validUntil, loyaltyCard }` or `null` (see Offers). `priceAt` is when the price was last known to be current, and `stale` says that is more than 14 days ago (see Stale prices). `priceStatus` and `usualPriceCents` say whether it is On Offer or at the Usual price (see Usual price and On Offer; the API value for the latter is `normal`).
- `notMatched`: `{ itemId, name, quantity, reason, soldAt }` for each Item the Trip cannot buy. `reason` is `'no_listing'` (no Store sells it now), `'excluded_store'` (only Stores excluded for this Trip sell it), `'rejected'` (every option was rejected) or `'store_cap'` (it is only sold at Stores that do not fit under the Store cap, including a Store brand item whose Store the cap kept out); `soldAt` is those Stores as `{ code, name }`, empty for `no_listing`. The page says why, offers "Raise the Store cap" for `store_cap`, and links each Item to the List in swap mode (`/list.html?swap=<itemId>`) to pick a substitute.
- `storeLists`: one per Store with something to buy, in Store order, as `{ store, items: [{ itemId, name, quantity, option, ticked, tickedAt }], totalCents }`. It is empty while the Trip is a draft.
- `rejectedOptions`: `{ itemId, listingId, store, name }` per rejected option, in the order rejected. `excludedStores`: `[{ code, name }]` in Store order.

### Extending an open Trip

There is one live Trip at a time, draft or confirmed, and Validation always adds to it (#52). There is no question: the Picked Items go on the open Trip, and a Trip is started only when none is open. The Trip is closed by closing it, not by validating. Design (#34, #52):

- **Draft**: Validation inserts the Picked Items into the draft; it is planned again from current prices when shown, so there is nothing to freeze.
- **Confirmed**: `extendTrip(deps, id, { add })` keeps every existing assignment and tick as frozen. Only these Trip Items are planned, by the same engine at current prices and Offers: the added Items; unticked Items whose List quantity changed; and unticked Items that are not matched or whose frozen Listing is no longer a candidate of the Item (retried, e.g. after a swap). Ticked Items are never touched.
- **Planning against the established Trip.** `planTrip` takes `established: { stores, main }`. The Trip's Stores are the Stores of the Trip's other (frozen) assignments and its main Store is read from their reasons (the Store of an Item with reason `cheapest`, `move_threshold` or `store_cap`; failing that, the Store with most Items). The engine starts from those Stores instead of an empty Trip, so the per-Item move threshold applies exactly as in Validation: a new Item stays at the main Store unless another Trip Store saves at least the move threshold, and goes to another Trip Store when the main Store does not sell it. A Store outside the Trip joins only while the Trip has fewer Stores than the Store cap and it adds value for the planned Items (more buyable Items, then savings at least the threshold per Item); otherwise the Item stays within the Trip's Stores, or is not matched with `store_cap`. A Store brand Item's own Store joins the same way. An Item that no Trip Store sells is not matched; like any confirmed Trip's, it is shown with reason `no_listing` and cannot be ticked. The Trip's Store exclusions still apply; its rejections and accepted suggestions only concern the Items they were made for.
- **Quantity change** on an unticked Item on the Trip: `PATCH /api/list/items/:id` with a quantity, or adding the Product again (`POST /api/list/items`), changes it on the Trip at once (`syncQuantityToOpenTrip`): a draft takes it, a confirmed Trip plans the Item again (a multi-buy Offer depends on quantity); suggestions accepted earlier for the Item are forgotten. A ticked Item keeps its ticked quantity, so a raised List quantity leaves only the extra on the List at close, Picked for the next Trip (`markBought`).
- **Removal** of an unticked Item from the List (`DELETE /api/list/items/:id`): it drops out of the open Trip at once (and its Store list). A ticked Item removed from the List stays on the Store list, and is still a purchase at close.
- Added Items start unticked and are tickable like the others. With nothing Picked, Validation answers 409 and the Trip is unchanged.

### The model

- **Draft**: `trips` holds the Trip, and `trip_items` holds the List's Items with their quantities at the moment of Validation. Each time a draft is shown, the comparison engine replans it from current prices. Trip-scoped choices are stored as more Trip inputs, so the next replan respects them: `trip_rejected_options` (trip, Item, Listing) and `trip_excluded_stores` (trip, Store) hold #19's; `trip_accepted_suggestions` (trip, Item, suggestion id) holds accepted suggestions; an accepted multi-buy suggestion also raises `trip_items.quantity`.
- **Confirmed**: each `trip_items` row stores the assignment that was shown: `listing_id`, `store`, `product`, `price_cents`, `effective_price_cents` and the `offer` (JSON), so the Store list still shows the Offer after it ends. These are NULL for a not matched Item. Store lists are read from these columns, so later refreshes do not change them. The Items stay on the List, also after the Trip is closed (#53). `trip_items.list_quantity` is the List's quantity the Trip last took, to tell a List change from a quantity the Trip itself raised (multi-buy).
- **Shopping** (`src/features/trips/shopping.ts`): a tick is `trip_items.ticked_at` (injected clock), set only while the Trip is confirmed. Closing sets `trips.closed_at` and status `'closed'`, and no Item leaves the List (#53). A ticked Item goes through `markBought` (`running-list.ts`): it is unpicked and keeps its quantity, or, if its quantity on the List was raised after the tick (by `PATCH` or by adding the Product again), only the extra stays, and it is Picked: that extra is still to buy. An unticked Item, and a not matched one, is Picked again (`pickAgain`): it was not bought, is not a purchase, and comes back on the next Trip. **This reverses owner decision #34** (closing dropped every Item of the Trip from the List), since the List is permanent in milestone 2. An Item removed from the List by hand during the Trip stays removed.
- **Restored history** (#55, migration `202612150000_restore-bought-history.sql`): closed Trips from before #53 took their bought Items off the List. Once, at the upgrade, every Product with a ticked purchase in a closed Trip and not already an Item on the List (chosen or fallback Product; a Store brand item matches its own Listing; removed Items do not count) comes back as an unpicked Item with the quantity and the Listing of its last purchase. A Product is restored once however often it was bought, Items on the List are untouched, and a recorded migration does not run again. It is a SQL migration because it needs only the tables, is recorded by the existing migration runner, and is a no-op on a fresh database. Adding a restored Product again from search or the Offers tab Picks it and adds to its quantity (the owner's rule for #50).
- **Purchases** (`src/features/trips/purchases.ts`): a closed Trip and its ticked Items are the purchase record. Read it with `listPurchases(db, { since })`: `{ tripId, itemId, listingId, name, store, product, quantity, priceCents, effectivePriceCents, tickedAt, closedAt }`, newest first by `tickedAt` (the moment it was bought). Read purchases with this, not SQL on `trip_items`.
- `trips.id` is `AUTOINCREMENT`, so the id of a discarded draft is never reused.

### The comparison engine

`src/features/trips/comparison-engine.ts` is deterministic and does no I/O. `trips.ts` loads everything it needs and calls `planTrip({ items, rules, excludedStores, offers, established? })` (`established: { stores, main }` only when extending an open Trip, see Extending an open Trip), with `rules` (move threshold, Store cap) read from the settings and `offers` the Offers running today by Listing id (`runningOffersByListing(db, now)`). Like the Matcher, it is tested through the API, not as its own seam. The engine has three stages:

1. `compareItem`, per Item. The candidate Listings become options, each priced with that Listing's best running Offer for the quantity (`bestOffer` in `effective-price.ts`), ranked by Effective price, then by Store order (`STORE_CODES`), then by Listing id. All options for the chosen Product come before all options for the fallback Product. So the fallback is used only when no Store sells the chosen Product (or when every option for it has been rejected or is at an excluded Store). Options the Trip rejected for that Item (`EngineItem.rejectedListingIds`) and options at `PlanInput.excludedStores` are dropped before ranking, so the next best option moves up.
2. `assignStores`, over the whole Trip (#18). It first picks the Trip's Stores, then gives each Item its best option at those Stores:
   - Stores of Store brand items (each has only its own Listing) are in first, in List order (the order the Items were added), and count toward the Store cap. The cap is never exceeded: a Store brand item whose Store no longer fits is not matched (`store_cap`); Store brand items at a Store already in the Trip are kept.
   - While under the cap, the Store adding the most value joins: first the one that makes the most not-yet-buyable Items buyable, then the one with the largest total saving, counting only Items that, under the per-Item rule below, would move there, then the lowest cost of the newly buyable Items, then Store order. With no Stores yet this picks the main Store: the one selling the most Items, cheapest for them. A Store that adds nothing does not join.
   - The Trip's main Store is its first Store: of the Store brand items' Stores, the one selling the most Items, cheapest for them; with none, the first Store picked above. The move threshold then applies per Item (#32): an Item stays at the main Store unless another Trip Store saves at least the threshold for its quantity (`pickOption`). An Item the main Store does not sell goes to its best option at the other Trip Stores, whatever the saving. A cheaper fallback Product never beats the chosen Product. An Item with no option at a Trip Store is not matched. Upsize and multi-buy suggestions replan the whole Trip, so they follow the same rule.
   - Each assignment comes back with `suggestions: []`.
3. `suggest`, per assigned Item (`src/features/trips/suggestions.ts`): fills `suggestions` relative to the assigned option (which, after #18, need not be the cheapest).

An engine Item is `{ itemId, kind, quantity, productListings, fallbackListings }`, built by `toEngineItem` in `trips.ts`:

- `productListings` comes from `productListings(db, listingId)` in `src/features/catalogue/products.ts`: the Listings of the Item's Product (`findListingsOfProducts` on `listing.productId`) at every Store that still sells it. A Store brand Listing has no Product, so it is just that Listing.
- `fallbackListings` is `productListings` of the Item's fallback Product, or empty when it has none.
- A Store brand item gets only its own Listing at its own Store (while sold), and no fallback.
- `otherPackSizeListings` and `rejectedSuggestions` (ids) feed the `suggest` stage. `withSuggestionInputs` in `trips.ts` adds them, and applies accepted Upsize suggestions to `productListings`.

Where the remaining tickets slot in:

| ticket | change |
|---|---|
| #18 Store assignment rules | done: `PlanInput.rules` (move threshold, Store cap) from the settings; `assignStores` picks the Trip's Stores, reasons `'move_threshold'` / `'store_cap'` |
| #19 rejections and exclusions | done: `PlanInput.excludedStores` and `EngineItem.rejectedListingIds`, dropped in `compareItem` before ranking. Stored in `trip_rejected_options` / `trip_excluded_stores` |
| #23 multi-buy Offer suggestions | done: the `multibuy` kind in `suggestions.ts` (see Suggestions) |
| #20 Upsize suggestions | done: the `suggest` stage (see Suggestions) |
| #22 Offers | done: `PlanInput.offers`; every option carries its `offer` (see Offers). Upsize suggestion options are priced with running Offers too |

### Suggestions

A suggestion proposes buying an Item another way that saves money. Each has a stable `id`, `<kind>-<subject>`. Accepting one is stored on the Trip (`trip_accepted_suggestions`) and changes only that Trip. Rejecting one is remembered on the Item (`item_rejected_suggestions`, `src/features/list/rejected-suggestions.ts`): the engine never makes a suggestion with that id for that Item again, until the Item's rejections are reset. A bought Item stays on the List (unpicked), so its rejections stay with it; a rejection counts for every Item row, past or present, with the same chosen Listing.

**Upsize suggestion** (`kind: 'upsize'`, id `upsize-<productId>`). For a compared Item whose assigned option is its chosen Product (not a fallback, not a Store brand item), with a known Pack size: a Listing of another Product with the same `good_key` and a larger Pack size in the same unit is suggested when its Unit price is at least 15% lower (`SUGGESTION_MIN_UNIT_PRICE_DROP`) and it saves at least €0.50 (`SUGGESTION_MIN_SAVINGS_CENTS`). Both are computed on Effective prices for the Item's quantity. `savingsCents` is what the same amount would cost at the assigned option's Unit price, minus the larger pack's Effective price. When several qualify, the one saving most is suggested. The suggested option is what the Trip would assign if the larger Product replaced the Item's own (`atProduct` in `planTrip`, a replan of the whole Trip), so it respects the Trip's excluded Stores, rejected options and Store cap, and is not suggested when taking it would leave another Item unbuyable or the Item itself not matched. Accepting it makes the larger Product the one compared across Stores for this Trip (the quantity stays the same, and rejections and Store exclusions still apply); the List keeps the Item's own Product. A rejection is per larger Product, so an even larger pack can still be suggested.

**Multi-buy Offer suggestion** (`kind: 'multibuy'`, id `multibuy-<quantity>`). For an assigned Item (Store brand items included, fallbacks not): each running multi-buy Offer (not `straight_price`) on its Product gives the next quantity above the Item's that completes a group. The engine replans the Trip with that quantity, and suggests it when the Item then gets a multi-buy Offer, costs at least 15% less per item than now and saves at least €0.50 over buying that many at today's price each. So the suggested `option` (possibly at another Store) is what accepting gives, within the Store rules, rejections and exclusions. `quantity` on a suggestion is how many it buys. Accepting raises the Trip's quantity of the Item (`trip_items.quantity`); the List is unchanged. A rejection is per quantity: it holds for later Offers and any Store, and a larger bundle can still be suggested.

### Usual price and On Offer

Every option in Validation, suggestions and Store lists included, has `priceStatus: 'normal' | 'on_offer'` and `usualPriceCents` (#29). It is judged against Price history, which holds shelf prices without Offers (Catalogue refreshes and Price checks alike):

- **Usual price** (`usualPriceCents` in `price-history.ts`): the median of the Listing's points from the 56 days before today; of an even number, the lower middle one. Today's point is left out, since it is the price being judged. Without earlier points it is the current shelf price.
- **On Offer** (`price-status.ts`): one item, at the quantity bought (Effective price / quantity), costs at least 5% (`ON_OFFER_MIN_DROP_PERCENT`) less than the usual price. Otherwise it is at the Usual price (`normal`).

So the `offer` field alone does not decide it. An Offer that only brings a raised shelf price back to usual is normal, as is a multi-buy Offer the quantity does not reach (1+1 for one). A price drop with no known Offer (a Store without a Connector) is on Offer. A permanent price cut therefore also reads as on Offer until the median catches up, after about 4 weeks of daily points. A confirmed Trip judges its frozen prices as of the day it was confirmed.

### Stale prices

A price is stale more than 14 days (`STALE_AFTER_DAYS`, `src/features/catalogue/stale-price.ts`, by the injected clock) after its date: when the Store last gave it (`listings.updated_at`, moved by a Catalogue refresh, the daily Offer fetch, a Price check or the live Jumbo search). A stale price is still compared; the Trip page shows it as stale.

**What a price's date really is (investigated for #33).** It says when we last looked, not when the Store last changed the price: the Stores give no such date.

**Retired Listings.** Hand-entered prices were removed (#73, migration `202612191940_remove-hand-entered-prices.sql`). A Listing that only carried one is deleted, unless a Trip or an Item refers to it: then it stays as a retired Listing (`store_listing_id` `retired:<id>`, `RETIRED_ID_PREFIX` in `listings.ts`) with no price, never sold, matched or searched. An Item moves to a real Listing of the same Product when there is one.

### Settings

Page: `public/settings.html` (the Settings tab). Code: `src/features/settings/`. Validation reads them every time a draft Trip is planned, so a change shows on the next Validation or reload of a draft.

| request | does |
|---|---|
| `GET /api/settings` | every setting's current value, defaults included: `{ moveThresholdCents: 50, storeCap: 3, homeBranches: {}, ntfyServerUrl: '', ntfyTopic: '' }` |
| `PATCH /api/settings` `{ <setting>: value, ... }` | changes the named settings, keeps the rest, returns all of them. All or nothing: 400 for an unknown setting, an invalid value or an empty body. `moveThresholdCents` is a whole number 0–10000, `storeCap` 1–4 (default 3), `homeBranches` see below, `ntfyServerUrl` and `ntfyTopic` see Watches and alerts (ntfy push) |

`homeBranches` holds the Home branch per Store as free text, e.g. `{ "dirk": "3026 Amsterdam Sierplein" }` (Store codes as keys, at most 100 characters each). A change replaces the whole map, and a blank entry clears that Store. **It is for display only: no price depends on it** (AH prices are national; Dirk prices are not branch-specific, see Dirk Connector).

To add a setting, add one entry to `SETTING_DEFINITIONS` in `settings.ts` with its default and a `parse` that validates a new value. The `settings` table is key → JSON value and only holds changed values, so no migration or route is needed. Read settings with `getSettings(db)`.

### Removing an Item from the Trip

`DELETE /api/trips/:id/items/:itemId` (#42) takes an unticked Item off the open Trip, draft or confirmed; it stays on the List, unpicked (#53). It returns the Trip. 409 for a ticked Item (untick it first) or a closed Trip; 404 when it is not on the Trip. The Trip page has a Remove button on each best option and unticked Store list row.

### Check prices on the Trip

Validate today, shop tomorrow (#39): "Check prices" on the Trip page calls `POST /api/trips/:id/price-check`. On a confirmed Trip it runs a Price check of the unticked Items and plans them again, exactly like Extend with every unticked Item replanned (`extendTrip(deps, id, { repriceAll: true })`): the Trip's Stores and main Store stand, ticked Items keep what they were ticked as. On a draft it runs the Price check and returns the replanned draft. It returns the Trip with `checkedAt` (when the check ran, by the injected clock) and `stores: [{ store: { code, name }, checked, unchecked }]`; the page shows "Prices checked 14:02 · 3 prices at Jumbo not checked." from them. A closed Trip answers 409.

The List page shows each Item's Store and Effective price on the latest open Trip ("€ 2,29 at Dirk on the Trip"), or the picked Listing's price without one (#38). Trip page names, suggestions and Review rows link to the Store's product page (#36, #37). The List page's "+ same item at another Store" chooses a Listing from that picker and links it to the Item's Product (`POST /api/matches/link`, #45).

Every page's nav shows the List's size, the open Trip's state (draft / shopping) and the Matches to review in scope `mine` (`public/banner.js`, #44); the Trip page shows a state line ("Shopping · 3 of 8 ticked · 2 Stores"). Pages and scripts are served with `Cache-Control: no-cache` (`src/server.ts`), so the browser always revalidates them.

### Price check

`checkPrices` (`src/features/trips/price-check.ts`) runs before Validation plans the Trip, and on the Trip's Price check: every Connector at once calls `refreshFromConnector` with the Listings of the Items (chosen and fallback Products, and the other Pack sizes of the good that Upsize suggestions compare with). Each Connector is asked in batches of its declared `batchSize` (AH 50, Dirk 50, Jumbo 20, Vomar 1), in the order the refs are given (the Items' own Listings, then the other Pack sizes, which only Upsize suggestions use; within each, the least recently checked first, so that repeated checks reach them all: `listingRefsOf`), and each batch is written in its own transaction as it arrives. Each Store has a time budget, measured on the injected clock: 10 s for Validation and the Trip (`validationBudget`; `deps.priceCheckTimeoutMs` in tests), and `listPriceCheckBudget` for the List's Price check (10 s plus 1.5 s for each batch after the first, at most 30 s). When it runs out, the batches written stay and the rest keep their last known prices; a late answer is dropped. A Store is marked "Connector broken" (see Connectors) only on an outright failure: an error, a block, or not one batch answered in time. `checkPrices` returns `{ store, checked, unchecked }` for each Store. Validation carries on with the last known prices and never fails because of a Store.

### Check prices on the List

"Check prices" on the List page (#68) calls `POST /api/list/price-check` (`checkListPrices` in `src/features/trips/list-side.ts`, with the List's comparisons and Take it). It checks the Listings of every Item on the List, Picked or not, on the Trip or not, with `listPriceCheckBudget`; the refs of Picked Items and Items on the Trip come first, then the other Items, then the other Pack sizes, so the first are the ones checked when a Store runs out of time. Then it replans the open Trip from those prices without fetching again: a confirmed Trip as the Trip's Check prices does (`replanTrip(db, now, id, { repriceAll: true })`, the step `extendTrip` runs after its own Price check; ticked Items untouched), a draft as it is shown. `trip.changedItems` counts the Items on the Trip whose Store or Effective price differs from before the check (null `trip` with no Trip open). The page shows "Checking prices…", redraws, then "Prices checked 14:02 · the Trip changed for 2 Items" (a link to the Trip, only when N > 0) and "· 3 prices at Jumbo not checked" for each Store with unchecked Listings.

## Offers

Code: `src/features/offers/`. GLOSSARY: Offer, Effective price, Connector.

### The Offer model

A Connector returns `SourceOffer`s (`src/price-sources/price-source.ts`):

| field | meaning |
|---|---|
| `listing` | `{ store, storeListingId }` of the Listing it applies to |
| `mechanism` | one of four kinds, below |
| `description` | the Store's own short text, shown as is: `1+1 gratis`, `2e halve prijs`, `2 voor 3.79` |
| `validFrom`, `validUntil` | first and last day, `YYYY-MM-DD` in Europe/Amsterdam, both inclusive |
| `loyaltyCard` | `'bonuskaart'` or `null`. The household carries the card, so tagged Offers count |

| `mechanism.kind` | fields | covers |
|---|---|---|
| `straight_price` | `priceCents` (one item) | "voor 1.49", "25% korting", "€1 korting", any single-item promo price. The Connector works out the price |
| `n_plus_m_free` | `buy`, `free` | "1+1 gratis", "2+1 gratis", "2+3 gratis" |
| `nth_item_percent_off` | `nth`, `percentOff` | "2e halve prijs" (`nth: 2, percentOff: 50`) |
| `n_for_price` | `count`, `priceCents` (all `count` together) | "2 voor 3.79" |

Personal and account-based offers are never returned. A Connector leaves out anything that is not a price reduction in the shop: online-only promotions, permanent multipack prices, labels.

### Effective price

`effectivePriceCents(listing, quantity, offer)` in `src/features/trips/effective-price.ts` works only on the `mechanism`, so a new Connector needs only a mapping. It is what the till charges for exactly the Item's quantity at the shelf price `listing.priceCents`:

- `straight_price`: quantity × promo price.
- `n_plus_m_free`: each full group of `buy + free` costs `buy` items; the rest pay shelf price. 1+1 for one item costs the shelf price (the free one is not counted: a multi-buy suggestion proposes taking it, see Suggestions).
- `nth_item_percent_off`: every `nth` item is `percentOff` cheaper; the total is rounded to the nearest cent once (2 × €2.29 at 2e halve prijs = €3.44).
- `n_for_price`: each full bundle costs `priceCents`; the rest pay shelf price.

If a Listing has more than one running Offer, the one cheapest for the quantity is used.

### Storage and the daily Offer fetch

- `offers` table: one row per Offer, mechanism as JSON. `runningOffers(db, clock)` / `runningOffersByListing` (`offers.ts`) return only Offers whose window contains today's household day by the injected clock, so expired Offers are ignored without being deleted.
- `refreshFromConnector(deps, connector, refs)` (`connector-refresh.ts`): for the refs at the Connector's Store, splits them into batches of the Connector's `batchSize` and, for each, calls `fetchListings(batch)` then `fetchOffers(batch)`, then in that batch's own transaction upserts each Listing at its fetched price, records it as the day's Price history point (latest wins, as at a Catalogue refresh), and replaces those Listings' Offers with the ones returned. It never throws for the Connector: it returns `{ listings, offers, checked, unchecked, error? }`; on an error the batches before it stay written. With `budgetMs` it stops asking when the Store's time budget runs out.
- `POST /api/offers/fetch` (`fetchOffersDaily`, also `npm run fetch:offers`): runs `refreshFromConnector` for each Connector in turn, with the household's Listings: every Listing ever put on the List as a chosen or fallback Product (removed and bought Items too), expanded through `productListings` to their matches. Returns `{ connectors: [{ store, ok: true, listings, offers } | { store, ok: false, error }], watchedOnOffer, push }` (`watchedOnOffer` and `push`: see Watches and alerts). A failing Connector does not stop the others and keeps its last prices and Offers. Safe to re-run.
- `GET /api/offers`: `{ offers: [{ listingId, store, name, priceCents, description, mechanism, validFrom, validUntil, loyaltyCard }] }`, the Offers running today, by Listing id.

The fetch runs daily at 08:30 (see Scheduled jobs).

### Offer folders

An Offer folder (GLOSSARY) is a Store's whole week of Offers, whatever the household buys (#58). A Connector that can read one has `fetchOfferFolder(): Promise<FolderOffer[]>` (`price-source.ts`); after each such Connector's household refresh, `fetchOffersDaily` fetches the folder and `replaceFolder` (`offer-folder.ts`) stores it. The storage and attach rule is Store-independent: the Dirk and Jumbo folders return the same `FolderOffer` and reuse it.

- A `FolderOffer` is `{ store, storeListingId?, name, url, mechanism, description, validFrom, validUntil, loyaltyCard }`. `storeListingId` is the Store's id for the product (the same id its Listings use); a group Offer ("Alle AH Roomboter 250 gram") has none. `mechanism` is `null` when the Store's text is not one (a percentage on a group, which has no shelf price). National Offers only: no personal Bonus, no online-only Offers.
- Folder Offers live in the `offers` table with `source = 'folder'`, next to the `source = 'listing'` rows `refreshFromConnector` writes. A folder fetch replaces that Store's folder rows as a whole, so a re-run never duplicates and an Offer the Store dropped goes; the household refresh only ever replaces its own rows. A folder row also reported by the household refresh (same Listing, mechanism and window) counts once.
- **Attach rule.** An Offer on a product whose Listing the catalogue has is on that Listing (`listing_id`), so it counts like any Offer: Validation, Watches and every surface below. An Offer on a product the catalogue lacks is stored with `listing_id` NULL and the Store's own `store_listing_id`, `name` and `url`. `attachFolderOffers` gives it the Listing once one exists; it runs at the end of every Catalogue refresh and Connector refresh. A folder-only product never becomes a Listing. A group Offer has no product id, so it never attaches and is kept for browsing.
- Expired Offers are ignored like any Offer (`runningFolder`, `runningOffers` check the window).
- **A folder Offer with no mechanism** (`mechanism` NULL: a text that is no price, #59) is stored as it is. `runningOffers` turns "N% korting" and "N,NN korting" into a `straight_price` from the Listing's price at that moment (Jumbo's folder has no shelf price), so it counts as On Offer like any Offer; any other text ("1,59 per 100 gram") is no Offer on the Listing and stays in the folder for browsing.
- A failed folder fetch (any request failing) keeps the last folder, sets "Connector broken" for the Store and lets the other Stores run. A success clears the status only if that Store's household refresh in the same run did not fail.
- The result of `POST /api/offers/fetch` gains `folders: [{ store, ok: true, offers } | { store, ok: false, error }]`, one per Connector with a folder.
- `GET /api/offers/this-week?q=` (the Offers tab's second half): `{ stores: [{ store: { code, name, url }, offers }] }`, the folder Offers running today by Store (Stores in the usual order, Stores with no match left out), each `{ name, url, listingId, inCatalogue, mechanism, description, validFrom, validUntil, loyaltyCard }`. `q` is searched by words, ignoring case and accents, in the Offer's name and its Listing's name. `inCatalogue` is `listingId !== null`. Offers past their last day are not shown. Store-independent: any Store's folder shows up. An Offer not in the catalogue (a product the catalogue lacks, or a group Offer) has `inCatalogue: false`; its `url` is the Store's own link for the product, or the Store's Offers page (`store.url`) for a group Offer.
- Wherever Listings are shown they carry `offer`: `GET /api/search` (`results[]` and `products[].listings[]`), `GET /api/list/autocomplete` (each candidate and its `listings[]`) and `GET /api/list` (an Item's `product`, `fallback` or Store brand `listing`, judged at the Item's quantity). It is `{ description, mechanism, validFrom, validUntil, loyaltyCard, onOffer }` for the Listing's best running Offer, or `null`. `onOffer` follows the On Offer rule (Effective price at the quantity against the Usual price), so a 1+1 seen at quantity 1 is shown with `onOffer: false` (`listing-offer.ts`). The mutating List endpoints (`POST`/`PATCH`) do not carry it.

### Offers tab

`public/offers.html`, nav entry "Offers", the banner links here. First "Your Items on Offer": the List Items with a chosen or fallback Product on Offer (`GET /api/watches/on-offer`), each with its Offer and Store. Then "This week's Offers" (`GET /api/offers/this-week`): by Store, a search box, each Offer with its Store link. An Offer on a Listing has "+ add to List" (`POST /api/list/items`: the Product becomes a Picked Item, or, if it is already on the List, that Item is Picked with one more); one not in the catalogue is marked "not in the catalogue" and has no button.

## Watches and alerts

Code: `src/features/watches/`. GLOSSARY: Watch. Every Item on the List is watched, Picked or not: both its chosen and its fallback Product trigger Offer alerts. There is no Watch button, no manual Watch and no automatic Watch; taking an Item off the List stops its alerts. In the app: the Offers tab (`public/offers.html`, see Offers tab below; the old `/watches.html` redirects to it) and the banner "N of your Items are on Offer this week" on every page (`public/banner.js`).

| request | does |
|---|---|
| `GET /api/watches` | `{ watches }`: every watched Product, by name |
| `GET /api/watches/on-offer` | `{ count, products }`: the watched Products on Offer today; `count` is the number of Items on the List with a chosen or fallback Product on Offer (an Item counts once); what the banner shows |

A watched Product is `{ listingId, productId, name, sizeText, itemIds, offers }`. `itemIds` are the Items that have it as chosen or fallback Product. Each of `offers` is an Offer running today on one of the Product's Listings (any Store), with that Listing's `listingId`, `store`, `name`, `priceCents` (shelf price) and `url`.

- Nothing is stored: the watched Products are read from the List on each call (a Store brand Listing is watched as itself).
- **Migration** `202612140000_watch-whole-list.sql`: Watches set by hand, whose Product was not on the List, became unpicked Items (quantity 1) once, and the `watches` table was dropped. Automatic Watches were never stored; bought Products return to the List as unpicked Items through #55 (see Restored history).
- **Alert evaluation** is `watchedProductsOnOffer(db, now)` (`watches.ts`). It only reads, so it is idempotent. `fetchOffersDaily` runs it after the Connectors, returns it as `watchedOnOffer` and sends the ntfy push for it.

### ntfy push

After the daily Offer fetch, Products of List Items on Offer are pushed through [ntfy](https://ntfy.sh) (`offer-push.ts`). Set `ntfyServerUrl` (an http(s) address, e.g. `https://ntfy.sh` or your own server) and `ntfyTopic` (letters, digits, `-`, `_`) on the Settings page, and subscribe to the topic in the ntfy app. The push is off while either is blank. On a public server anyone who knows the topic can read it, so choose one that is hard to guess. Servers that require an access token are not supported.

- One message per run, `POST <server>/<topic>`: the title is "N Watched Products on Offer", then a line per Product with Store, Offer text and last day. A very long one ends with "and N more: see the app".
- **Not re-sent**: only Offers not pushed before are listed (`pushed_offers`). An Offer is the same one while its Listing, validity window and mechanism are, so next week's Offer or new terms are pushed again.
- **Failures** never fail the fetch. `push` in the result is `{ status: 'sent', products } | { status: 'disabled' } | { status: 'nothing_new' } | { status: 'failed', error }`. A failed push records nothing, so the next run (the next morning, or `npm run fetch:offers` by hand) sends the Offers still running then. The CLI logs it and exits 0.
- Tests publish to a fake ntfy server on a loopback port (`test/support/fake-ntfy.ts`).

## Connectors

A Connector (ADR-0007) is a `PriceSource` for one Store, in `src/price-sources/<store>/`. #26 Jumbo and #27 Dirk follow the AH Connector:

1. **`<store>-parser.ts`, pure.** Raw response text in, `{ listings: SourceListing[], offers: SourceOffer[] }` out. Map the Store's promotions onto the four mechanisms here, and nowhere else. One exception: a folder text that needs the shelf price (Jumbo's "25% korting", which comes with no price) is stored with no mechanism, and `runningOffers` prices it from the Listing (see Offer folders). Use the Store's structured fields where it has them, not display text. Keep a Store's `storeListingId` stable (AH `wi…`, Jumbo's sku, Dirk's `productId`, Vomar's article number), so the Connector updates the Listing already there instead of adding a second one. Tested on recordings (Seam 2), including one with an Offer.
2. **`<store>-connector.ts`, HTTP.** `class XConnector implements Connector`, with `store` and `batchSize` (how many Listings one Price check batch asks about; the Seam 2 test checks it fetches exactly those refs). Every request goes through one `PoliteHttp` per Connector, passed in through the constructor (default `new PoliteHttp()`). It sends one request at a time, at least 1 s apart, over a plain connection: no proxies, nothing that gets around bot protection. The one exception is Jumbo, which sends the website's own client headers and nothing else (ADR-0006). Tested with a fake `fetch` answering recordings.
3. **`fetchListings(refs)` then `fetchOffers(refs)`** are called back to back for the same refs by `refreshFromConnector`. If one response carries both (as at AH; likely at Dirk and Jumbo too), keep it in `fetchListings` and use it up in the next `fetchOffers` for the same refs, so a refresh costs one request per batch. Ignore refs of other Stores and ids that aren't yours. Return only what was asked for.
4. **`healthCheck()`**: one cheap real request (#25).
5. **Wire it** into `connectors` in `productionDeps()` (`src/config.ts`). The daily Offer fetch and the Price check then include it with no other change.

A Connector signals failure by throwing (see the price source interface for which error); it never returns partial data to hide one. `PoliteHttp` aborts a request unanswered after 8 s (30 s at AH, whose category pages are about 3 MB).

### "Connector broken" status

One status per Store, in `src/features/connector-status/connector-status.ts` (table `broken_connectors`, a row meaning broken):

| function | does |
|---|---|
| `markConnectorBroken(db, store, error, at)` | sets it; `since` stays at the first failure, `error` is the latest |
| `markConnectorWorking(db, store)` | clears it |
| `brokenConnectors(db)` | `[{ store: { code, name }, since, error }]`, in Store order |

`refreshFromConnector` sets it on failure and clears it on success, so the daily Offer fetch and the Price check both do, as do the Catalogue refresh and the live Jumbo search (see Autocomplete); a refresh with no Listings at that Store changes nothing. The daily health check uses the same two functions (below).

- `GET /api/connectors`: `{ broken: [...] }`.
- Every Trip carries `brokenConnectors`, shown as a warning on the Trip page. Every other page loads `banner.js`, which warns from `GET /api/connectors`.
- Every option of a Trip carries `priceFrom`: while its Store is broken, the household day (`YYYY-MM-DD`) its price was last seen, shown as "price from <date>"; otherwise `null`. Confirming the Trip freezes it with the price.

### Daily health check

`checkConnectorHealth(deps)` (`src/features/connector-status/health-check.ts`) calls each Connector's `healthCheck()` in turn, 30 s apart (`HEALTH_CHECK_STAGGER_MS`; `deps.sleep` in tests). A failed check, or one that throws, sets "Connector broken" and a successful one clears it. Every Connector in `deps.priceSources.connectors` is included. Run it with `POST /api/connectors/health-check` (`{ connectors: [{ store, ok: true } | { store, ok: false, error }] }`) or `npm run check:connectors` (exit code 1 if any failed). The tests never run the live check.

It runs daily at 07:00 (see Scheduled jobs). A failed check is not retried (a Store that is down would be asked again and again); tomorrow's run, the daily Offer fetch and any Price check clear "Connector broken" once the Store answers.

### AH Connector

`src/price-sources/ah/`. AH mobile API (`api.ah.nl`); reference gwillem/appie-go.

**Offer folder (AH's Bonus folder, the whole week, #58).** `fetchOfferFolder()`, with the same anonymous token and headers, reads two endpoints (recorded 2026-12-09 in `test/recordings/ah-bonus-metadata.json` and `ah-bonus-section-{zuivel,fruit,baby}.json`; the app's other Bonus endpoints, `bonuspage/v1|v2/metadata` and `v2/section` without `promotionType`, answer 500):

1. `GET /mobile-services/bonuspage/v3/metadata` lists `periods[]` (this week; the next once published, `nextPeriodVisibleFrom`), each with `tabs[].urlMetadataList[]`: `{ url, bonusType, description, count }`. Only `bonusType: NATIONAL` entries are read (one per category such as `Zuivel, eieren`, found under the "Alle Bonus" tab). The "Uitgelicht" `SPOTLIGHT` entry repeats offers of the categories; `AHONLINE`, `GALL`, `GALLCARD` and `ETOS` are other shops or online-only.
2. `GET /mobile-services/<url>` for each, e.g. `bonuspage/v2/section?application=AHWEBSHOP&date=2026-12-07&promotionType=NATIONAL&category=Zuivel%2C%20eieren`, answers `{ sectionType, sectionDescription, bonusGroupOrProducts: [{ bonusGroup } | { product }] }`. A `product` is a full AH product (`webshopId`, `title`, `priceBeforeBonus`, `discountLabels`, `bonusStartDate`/`bonusEndDate`, `promotionType`): the same shape as the products endpoint, so it uses the same mechanism mapping. A `bonusGroup` (`segmentDescription` "Alle AH Roomboter 250 gram", `discountLabels`, dates, `promotionType`, `storeOnlyPromotion`) has had an empty `products` array in every sample; a group with products would be read per product. The same Offer can sit in several sections and is kept once.
3. Left out: `promotionType` other than `NATIONAL` (no personal Bonus is visible anyway), names starting `Online only:` (AH files those as national), and labels that are not a price (`DISCOUNT_FESTIVE_FAVOURITE`, `DISCOUNT_FALLBACK`, bundles). A group whose label has no mechanism without a shelf price (`DISCOUNT_PERCENTAGE`, `DISCOUNT_AMOUNT`, `DISCOUNT_WEIGHT`, tiered prices) is kept as text only (`mechanism: null`). About 27 section requests, one at a time, 1 s apart; any failure fails the whole folder so a half folder never replaces the last one. Storage and attach rule: Offer folders under Offers.

- **Token**: `POST /mobile-auth/v1/auth/token/anonymous` with `{"clientId":"appie-ios"}`, sent with the AH app's headers (`ah-connector.ts`). It is kept in memory and replaced once on a 401 (it lasts about 7 days). Anonymous means national prices and national Bonus only, never personal Bonus.
- **Listings and Offers**: `GET /mobile-services/product/search/v2/products?ids=…&sortOn=INPUT_PRODUCT_IDS`, 50 ids per request. `storeListingId` is `wi<webshopId>`. AH's Bonus pages list groups without product ids, so `fetchListings()` and `fetchOffers()` without refs return nothing.
- **Search**: `GET /mobile-services/product/search/v2?query=…`, without sponsored products.
- **Whole range** (`fetchRange`, #78), in two steps:
  1. Every page of each of AH's 27 top-level categories (`TOP_CATEGORIES` in `ah-connector.ts`): `GET /mobile-services/product/search/v2?query=&sortOn=PRICELOWHIGH&taxonomyId=<id>&page=<n>&size=1000`. A top-level category gives everything under it, milk and other small sub-categories included. AH gives at most 3,000 products of one listing (page 3 answers 400), so a larger category (Drogisterij, soups and sauces, beer and wine on 20 December 2026) is also read from `sortOn=PRICEHIGHLOW`; past 6,000 products a category would be cut short. On 20 December 2026 the categories held 42,837 rows, which overlap (a product counts once, by `webshopId`). A category without any product fails the refresh.
  2. Every known AH Listing that no category returned, by id, 50 per request. The categories are incomplete, so only this shows that AH no longer sells a Listing: it answers with a gone status, or leaves the id out.

  About 170 to 200 requests in all. That is an estimate: a whole refresh has not yet been measured against AH.
- **What the range does not cover.** A *new* product that is in none of the 27 categories is not found (a known one is, by id). AH's API gives no list of categories (the facet of an unfiltered search is cut off), so the top-level ids are written down and a category AH adds goes unnoticed. Seasonal ones such as `Kerst` and `AH Voordeelshop` turn up inside `1057` (Koken, tafelen, vrije tijd), but may not be wholly under it. On the first real run (20 December 2026) every category held as many distinct products as AH's total for it; of the 3,369 known Listings no category returned, looked up by id, AH still sold 3.
- **No longer sold**: `orderAvailabilityStatus` `NO_LONGER_IN_ASSORTMENT` or `NOT_IN_ASSORTMENT`. AH still returns such a product, with a price, in categories and by id; it is never a Listing, so neither a refresh nor a Price check counts it as seen.
- **Sold without a price**: a product that is not gone but has no `priceBeforeBonus` (4 of 1,110 in one category) is no Listing either, but a refresh keeps the known one sold at its last price (see Catalogue refresh, Sold now).
- **Health check**: a new token, then product 3834; ok if it has a `priceBeforeBonus`.
- **Prices**: the Listing's price is `priceBeforeBonus` (the shelf price). A few products come without it (seen on announced Bonus products in category pages); they are left out rather than given a wrong price, so they are not offered until AH gives the price again. `currentPrice` is set only when a Bonus changes the single-item price, and is **null for multi-buy Bonuses** (1+1, 2e halve prijs, 2 voor €X), which is why the Effective price is computed. The Unit price comes from `salesUnitSize`, as for every Store, not from `unitPriceDescription`, which is null on some Bonuses.
- **Mechanism**: read from `discountLabels[].code`, not from the `bonusMechanism` text, whose casing and wording vary: `DISCOUNT_X_PLUS_Y_FREE` (`count`, `freeCount`), `DISCOUNT_ONE_HALF_PRICE` (`count`), `DISCOUNT_X_FOR_Y` (`count`, `price`), `DISCOUNT_FIXED_PRICE` (`price`), `DISCOUNT_PERCENTAGE` and `DISCOUNT_AMOUNT` (`currentPrice`, or computed), `DISCOUNT_BONUS` (`currentPrice`). Only `promotionType: NATIONAL` counts. Online-only bundles (`DISCOUNT_BUNDLE`, `AHONLINE`), permanent "volume voordeel" multipacks (`DISCOUNT_BUNDLE_BULK`, until 2999-12-31) and `Feestfavoriet` are not Offers. Every AH Offer is tagged `bonuskaart`.
- Recordings: `test/recordings/ah-*.json` (week 50, 2026). `ah-search-n-voor-x.json` includes sponsored products. From 19 December 2026: `ah-category-6401-page0.json` and `page1.json` (a category of two pages, trimmed to three products each), `ah-products-by-ids-assortment.json` (one product sold, two gone) and `ah-blocked-403.html` (AH's block page).

### Vomar Connector

`src/price-sources/vomar/`. The JSON API behind www.vomar.nl (`https://www.vomar.nl/api`). No key or cookie; requests carry a User-Agent naming this app; `robots.txt` allows everything (19 December 2026).

- **Whole range** (`fetchRange`): `GET /departments` (departments and their main groups), then `GET /products?department=<n>&mainGroup=<n>` for each main group, which answers `{ products, total }` without pages (`total` must match). On 19 December 2026: 86 requests, 6,389 products, all priced.
- **Particular Listings** (Price check, daily Offer fetch): `GET /products/<article number>`, one request each (`batchSize` 1), so a Price check of many Vomar Items may run out of its time budget partway. This is the data the product page shows, in 320 bytes instead of the 240 kB page. A 404 means Vomar does not sell it.
- **Listings**: `storeListingId` is `articleNumber`. `price` is in euros; the size text is `contents` and `unit` (`450 gram`; `per stuk` has no Pack size). A product without a name or price is left out. The link is `https://www.vomar.nl/producten/x/x/x/<article number>`, which Vomar redirects to the product's page.
- **No Offers**: Vomar publishes them only in a folder, so there is no Offer folder and `fetchOffers` returns nothing. No search either.
- **Health check**: product 118213 (Brinta Havermout); ok if it has a price.
- Recordings (19 December 2026): `test/recordings/vomar-departments.json` (trimmed to three main groups), `vomar-products-main-group.json` (one whole answer), `vomar-product.json` and `vomar-product-not-found.json`.

### Dirk Connector

`src/price-sources/dirk/`. The GraphQL gateway behind dirk.nl (`POST https://web-gateway.dirk.nl/graphql`). No API key or token; requests carry the site's `Origin` and a User-Agent naming this app.

**Dirk prices are not branch-specific.** They do not follow the Dirk Home branch in the settings, which is only kept for display. Every request prices with `storeId: 66`, the id the dirk.nl website itself uses for everyone. That id is not a branch number, and no mapping from the 137 branches to price ids is known. Asking with a real branch number does not give that branch's prices: on 2026-12-08, `3026` (and `36`, `1`) answered default list prices without any Offer; on 2026-12-09, `3026` answered `null` for every product (`test/recordings/dirk-products-branch-number.json`). So a price or Offer at your own branch can differ from what the app shows. If a real mapping turns up, `DIRK_PRICE_STORE_ID` in `dirk-connector.ts` is the one place to change.

- **Whole range** (`fetchRange`): `GET https://www.dirk.nl/products-sitemap.xml` (plain XML, 1.4 MB), whose product page addresses end in the `productId`; then `products` (below) for every id in it and every known one, 50 per request. The sitemap leaves products out, so a known Listing not in it is gone only when Dirk does not price it by id either. A sitemap without product ids counts as a block. On 19 December 2026 the sitemap held 7,614 ids and another 1,898 ids were known only from Checkjebon (a sample of 50 of those all came back `null`), so about 192 requests.
- **Listings and Offers**: `products(storeId: 66, productIds: […])`, 50 ids per request. A product Dirk does not sell comes back `null` and is left out. `storeListingId` is the `productId`. Ask one `products` field per request: aliasing several returned only `null`s.
- **Prices**: the Listing's price is `normalPrice`. `offerPrice` is 0 without an Offer.
- **Mechanism**: always `straight_price` at `offerPrice` (no multi-buys seen in Dirk's folder). The window is that of the folder offer (`offers[]`, Wednesday to Tuesday); the description is its banner and price (`STUNTPRIJS voor 0.89`). No loyalty card.
- **Without refs**: `fetchListings()` and `fetchOffers()` return nothing; the app only refreshes Listings it knows.
- **Search**: `searchProducts`, without products that have no `productAssortment`.
- **Health check**: product 93179; ok if it has a price.
- **Offer folder (#59).** `fetchOfferFolder()` is one request to the aanbiedingen page's own query: `offersBySection` with no `sectionIds` and no `date` returns every section of this week (about 180 aanbiedingen, 490 products on 2026-12-09, 150 KB). Each aanbieding has `articles` (its products, with `productId` and their own `offerPrice`), `bannerText`, `actionPrice` and a `disclaimerStartDate`/`disclaimerEndDate` window (Wednesday to Tuesday, a weekend or non-food week for some). Each article is one `FolderOffer`: `storeListingId` the `productId`, a `straight_price` at the article's `offerPrice` (an aanbieding can price its articles differently), text `<bannerText> voor 0.79`, no loyalty card; the same product, text and dates twice counts once. An aanbieding with no articles would be a group at its `actionPrice` (none seen). Dirk has no online-only Offers and no personal ones. Introspection is off, so the query was found from the dirk.nl site's own script (`_nuxt/…`). Recording: `test/recordings/dirk-offers-by-section.json` (2026-12-09, 42 of the 180 aanbiedingen: whole sections for vegetables, meat/fish and dairy, 6 non-food, and the three whose articles have different prices). The query takes an optional `date` (the site passes it for the upcoming week); it is not used, so only the current week is stored.
- Recordings: `test/recordings/dirk-*.json` (`dirk-branch-prices.json`: week of 2026-12-02, store 66). For the whole range (19 December 2026): `dirk-products-sitemap.xml` (six of the addresses), `dirk-range-products.json` and `dirk-products-not-sold.json`.

### Jumbo Connector

`src/price-sources/jumbo/`. The mobile API is gone, so this uses the website's GraphQL API (`POST https://www.jumbo.com/api/graphql`) with the web client's Apollo headers (`apollographql-client-name: JUMBO_WEB-search`, `apollographql-client-version: master`) and a User-Agent naming this app. That deviates from ADR-0007's no-bot-protection rule: **read `docs/adr/0006-jumbo-known-listings-re-priced-weekly.md`** for exactly what is sent, what is still refused, and how to revert (remove it from `productionDeps()`). If Jumbo answers with a block or challenge, the Connector fails and the Store shows as broken; nothing escalates.

- **Listings and Offers**: aliased `product(sku)` fields, up to 20 per request. `storeListingId` is the `sku` (`698702PAK`). A sku Jumbo does not know comes back `null` and is left out.
- **Catalogue refresh** (`fetchRange`): every known Jumbo Listing, asked that way (about 770 requests, at least 13 minutes); no category or page walk, so new Jumbo products do not come in this way (they come in through the live search, see Autocomplete). A Listing Jumbo does not return is no longer sold. The first 403, 429, challenge page or unexpected answer ends it, with no further request and nothing written. Jumbo's Price history is kept.
- **Search**: `searchProducts(input: {searchType: "keyword", searchTerms, offSet: 0})`, first page only (about 40 products).
- **Prices**: euro cents. The Listing's price is `price.price` (regular). `price.promoPrice` is the price of one item during a price promotion, null for multi-buys. `packSizeDisplay` is the size and is often null (it is then in the name).
- **Mechanism**: from `promotions[].tags[].text`, the only description Jumbo gives (`volumeDiscounts` was empty on every recorded promotion): `N+M gratis` is `n_plus_m_free`, `Ne halve prijs` is `nth_item_percent_off` (50%), `N voor X,XX` is `n_for_price`; otherwise a `promoPrice` below the regular price is `straight_price` (`25% korting`, `€ korting`). The window comes from `start`/`end` (day, Dutch month name, year). Not Offers: delivery deals (`Gratis bezorging`, `€ 3,00 bezorgkorting`) and anything tagged `Alleen online`. No loyalty card.
- **Without refs**: `fetchListings()` and `fetchOffers()` return nothing.
- **Health check**: the search `halfvolle melk`; ok if it returns products.
- **Not done**: no EAN (it would cost a request per product), so Jumbo Listings match on name and size only.
- **Offer folder (#59).** `fetchOfferFolder()` is one request to the query the aanbiedingen page (`www.jumbo.com/aanbiedingen/nu`) is built from: `promotions { id title tags { text } group hidden active start { iso } end { iso } url products { sku title link } }`, 1.2 MB, with the headers of ADR-0006 and nothing else. No page, category or product is walked and no `price` is asked: a product's `price` is null inside a promotion. About 400 promotions (399, 7,757 skus on 2026-12-09), this week's, next week's and the seasonal ones. Kept: `group` `Week` and `Seizoen` that are `active` and not `hidden` (exactly the 180 the page shows). Left out: `GeenBestelkosten` (delivery deals: "Gratis bezorging", "€ 3,00 bezorgkorting"), `Nvt` (vouchers, repricing and other system promotions), any promotion tagged `Alleen online` (also `Alleen online - OP=OP`), and `Alleen in de slijterij` (a liquor store; AH's Gall & Gall is left out too). `Alleen in de winkel` stays. Each sku in a promotion is one `FolderOffer`: name and link from the product, the promotion's tag as the text and dates (`start`/`end` day, Amsterdam), no loyalty card. A promotion with no skus (`Welke biermerken zijn bij jouw Jumbo in de aanbieding?`) is a group, linking to its own page. A product Jumbo no longer has (`__MISSING_PRODUCT__`) is skipped. **Mechanism** is read from the tag text as for Listings (`1+1 gratis`, `2+1 gratis`, `2e halve prijs`, `N voor X,XX`) plus `voor X,XX` (one item costs that); `25% korting`, `4,00 korting` and the like have no shelf price to apply to, so they are `mechanism: null` with the text, and `runningOffers` prices them from the Listing's own price (see Offer folders). Recording: `test/recordings/jumbo-promotions.json` (2026-12-09, 19 promotions of the 399 with at most 4 skus each; it keeps one of each kind left out).
- Recordings: `test/recordings/jumbo-*.json`, trimmed from live responses of 2026-12-09 (`jumbo-search.json`, `jumbo-products.json`, `jumbo-graphql-error.json`, `jumbo-promotions.json`) and of 2026-12-19 (`jumbo-products-unknown-sku.json`). `Ne halve prijs` was not seen live; its test edits a recording's tag text.

## Known limits

Behaviour that is understood and left as it is, until the owner decides otherwise.

- **Prices of Listings off the List.** Daily Offer fetch and the Price check ask about the chosen and fallback Products and, for Upsize suggestions, other Pack sizes of the same good; any other Listing keeps the price of its Store's last Catalogue refresh, or of a later live fetch (up to a week old or older). Its Offers come from the AH, Dirk and Jumbo Offer folders (#58, #59); Vomar gives no Offers.
- **Folder Offers with no price (#59).** A folder Offer whose text gives no price and is not "N% korting" or "N,NN korting" (Jumbo's "1,59 per 100 gram") is shown on This week's Offers but is not On Offer on the Listing: with no Effective price there is nothing to judge it against the Usual price (GLOSSARY: On Offer), so it is not in search, autocomplete or the List, and it triggers no alert.
- **Dirk and Home branch (#27).** Dirk prices are national, not for the Home branch.
- **Online vs in-store prices.** Every price here comes from a chain's website or app, not from the shelf. Jumbo is documented (Consumentenbond, 2018 and 2020) as using several price levels per branch, also online, so its price may not match your branch. Dirk says it has no card or app prices and the site prices every user at one internal store id (66), but whether branches differ is unknown. For AH no difference in regular prices was found, but some Bonus items are store-only, some bundles are online-only (`AHONLINE`), and Bonus prices need the Bonus card. For Vomar nothing could be checked. See [docs/research/online-vs-store-prices.md](docs/research/online-vs-store-prices.md).

## Licence

Released under the GNU Affero General Public License, version 3 or any later version (`AGPL-3.0-or-later`, see `LICENSE` and [ADR-0008](docs/adr/0008-released-under-agpl.md)). Copyright (c) 2026 Nik.

- **Covered**: the code, the tests, the documentation and the ADRs.
- **Not covered**: the skills in `.claude/skills/`, which keep their own licences, and the Stores' names and data, including the recorded answers in `test/recordings/`.
- **Contributions** come in under the same licence, with no contributor agreement.
- If you change the app and let others use it over a network, offer them your changed source. The More page links to it; set `SOURCE_URL` to its address.
