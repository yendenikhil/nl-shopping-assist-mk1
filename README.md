# NL Shopping Assist

A household grocery List with cross-Store price comparison, for one household, running on a Raspberry Pi and reached over Tailscale (ADR-0003). Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`. Spec: issue #1.

## Run it

Needs Node.js 22.18 or later. Node runs the TypeScript directly, so there is no build step. SQLite is Node's built-in `node:sqlite`, so nothing native has to compile on the Pi.

```sh
npm install
npm run dev        # API + phone frontend + SQLite on http://localhost:3000, restarts on change
npm run check      # typecheck + full test suite (what must stay green)
```

Other scripts: `npm test` (tests only), `npm run test:watch`, `npm run typecheck`, `npm start` (no watch, for the Pi), `npm run fetch:offers` (the daily Offer fetch, once).

The catalogue starts empty. Fill it once:

```sh
npm run import:baseline                                                  # live Checkjebon dataset (~10 MB)
npm run import:baseline -- --recording test/recordings/checkjebon-sample.json   # offline, 184 Listings
```

Environment: `PORT` (3000), `HOST` (`0.0.0.0`, so phones on the tailnet can connect), `DATABASE_PATH` (`data/shopping.db`, git-ignored).

## Stack

- **Backend**: TypeScript on Node, [Hono](https://hono.dev) for HTTP (`@hono/node-server`).
- **Database**: SQLite through `node:sqlite` (`DatabaseSync`, synchronous).
- **Frontend**: static HTML, CSS and plain ES modules in `public/`, with no framework and no build. It is phone first. There are no frontend tests in mk1.
- **Tests**: Vitest.

TypeScript runs through Node's type stripping, so source files must only use erasable syntax: no `enum`, no `namespace`, no constructor parameter properties. Import local files with their `.ts` extension. `tsconfig.json` enforces both rules.

## Layout

```
deploy/systemd/             Pi units: daily Baseline catalogue import and Offer fetch timers
migrations/                 one .sql file per schema change (see Migrations)
public/                     frontend: index.html (search), list.html, trip.html, styles.css, <page>.js per page
src/
  server.ts                 entry point: real deps, serves /api and public/
  app.ts                    createApp(deps): mounts each feature router
  config.ts                 env settings + productionDeps()
  deps.ts                   AppDeps: { db, clock, priceSources }
  clock.ts                  Clock interface, systemClock, FakeClock
  stores.ts                 the Store codes in scope
  db/                       openDatabase(), transaction(), migration runner
  price-sources/
    price-source.ts         THE price source interface, the Offer model, Connector, PriceSources
    polite-http.ts          the only HTTP client a Connector uses (one at a time, >= 1 s apart)
    checkjebon/             Baseline catalogue: parser + PriceSource implementation
    ah/                     AH Connector: ah-parser.ts (pure) + ah-connector.ts (HTTP)
  features/<area>/          one folder per feature area
    routes.ts               <area>Routes(deps): Hono router
    *.ts                    the feature's logic and persistence
  cli/                      one-off commands (import-baseline.ts, fetch-offers.ts)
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
4. If it needs a page, add `public/<page>.html` and `public/<page>.js`, and add a link to the `<nav>` in each page.
5. Put its tests in `test/features/<area>/`.

Read other areas' data through their modules (for example `src/features/catalogue/listings.ts`), not with raw SQL against their tables.

### Migrations

These are plain SQL files in `migrations/`, named `YYYYMMDDHHMM_<slug>.sql` (e.g. `202612080900_stores-and-listings.sql`). At startup, `openDatabase()` applies every file not yet recorded in `schema_migrations`, in file-name order, each in its own transaction. Files are tracked by name, so tickets built in parallel can each add one without conflict, and a file that sorts before one already applied still runs. To keep that safe:

- Use the current time in the name, plus a slug specific to your ticket.
- Never edit a migration after it has been merged. Add a new one instead.
- Only depend on tables from migrations that are already merged, not on another in-flight ticket's migration.

## The price source interface

`src/price-sources/price-source.ts`. The Baseline catalogue and every Store Connector implement `PriceSource`:

| method | meaning |
|---|---|
| `search(query)` | free-text search at the source |
| `fetchListings(refs?)` | current Listings for those `{ store, storeListingId }` refs. With no refs it returns everything the source has, which is how the Baseline catalogue import gets the whole dataset |
| `fetchOffers(refs?)` | Offers running now for those refs. With no refs, whatever Offers the source can list on its own (a Store folder). The Baseline catalogue has none |
| `healthCheck()` | one cheap real request: `{ ok: true }` or `{ ok: false, error }` |

The app receives its sources as `deps.priceSources`: `{ baseline, connectors }` (`PriceSources` in the same file). A `Connector` is a `PriceSource` with a `store`; add yours to `connectors` in `productionDeps()` (`src/config.ts`). Nothing outside `src/price-sources/` and `src/config.ts` imports a concrete source. Prices are integer euro cents throughout. Offers and Connectors: see the Offers and Connectors sections.

`CheckjebonPriceSource` (`src/price-sources/checkjebon/`) is the Baseline catalogue. `parseCheckjebonDataset` turns the raw `supermarkets.json` into `SourceListing`s. It derives a stable `storeListingId` per Store: AH `wi…`, Jumbo SKU+suffix, Vomar's trailing number, and the whole value for Dirk and Lidl. Listings are unique on `(store, storeListingId)`.

## The clock

Read time only through `deps.clock.now()`. `src/clock.ts` is the only file allowed to touch the system time, and `test/clock-guard.test.ts` fails if any other file calls `Date.now()`, `new Date()`, or SQL `CURRENT_TIMESTAMP`/`'now'`. Store timestamps as ISO 8601 strings.

## Writing tests

There are two seams (spec, Testing Decisions). Test behaviour a shopper would recognise, not tables or internal calls.

**Seam 1, the HTTP API (the default).** `createTestApp()` builds the real app on a fresh in-memory SQLite database. Only the price sources (a `FakePriceSource`) and the clock (a `FakeClock`) are substituted.

```ts
import { expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

it('updates a Listing with the next day\'s price', async () => {
  const api = createTestApp({
    now: '2026-12-08T06:30:00Z',                       // injected clock start
    listings: [aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 355 })],
  });
  await api.post('/api/catalogue/import');

  api.clock.set('2026-12-09T06:30:00Z');               // or api.clock.advanceDays(1)
  api.baseline.listings = [aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 329 })];
  await api.post('/api/catalogue/import');

  const res = await api.get('/api/search?q=botergoud');
  expect(res.body.results).toEqual([expect.objectContaining({ priceCents: 329 })]);
});
```

- `api.get/post/put/patch/delete(path, body?)` returns `{ status, body }` with the JSON already parsed.
- `api.baseline` is the fake Baseline catalogue. Change its `listings` or `offers` between calls, or set `failWith = new Error(...)` to simulate an outage.
- `aListing({ name, ...overrides })` fills in defaults, so a test only spells out what it cares about. `anOffer(listing, { mechanism, ...overrides })` does the same for an Offer (AH Bonus week 2026-12-07..13 by default).
- Store Connectors: `createTestApp({ connectors: [new FakeConnector('ah', listings, offers)] })`. `requestedRefs` shows which Listings it was asked about. See `test/features/offers/` and `test/features/trips/effective-price.test.ts`.
- To run the real Checkjebon code over a recording, pass `baseline: new CheckjebonPriceSource({ download: async () => readRecording('checkjebon-sample.json') })`.

**Seam 2, Connectors and parsers.** Raw recorded response in, Listings and Offers out (see `test/price-sources/checkjebon-parser.test.ts`, `ah-parser.test.ts`). Put recordings in `test/recordings/` and load them with `readRecording(fileName)`. A Connector's HTTP behaviour (token, batching, spacing) is tested by giving its `PoliteHttp` a fake `fetch` that answers with recordings, plus a `FakeClock` and a `sleep` that advances it (`test/price-sources/ah-connector.test.ts`). Tests never touch the network.

## Search

`GET /api/search?q=…` searches the names of every Store's Listings, which covers brands because the brand starts the name. Matching ignores case, accents and punctuation (`calve` finds `Calvé`, `coca-cola` finds `Coca cola`). Every query word must match a word in the name: exactly, as the start of a word, inside a word, or with one typo (two for words of 8 or more letters; not within the first three letters). Results are ranked by match quality, then shorter name, then price, and capped at 50.

## Pack size and Unit price

Every Listing the API returns carries `packSize` (`{ amount, unit: 'g' | 'ml' | 'piece', text }`, the total with multipacks multiplied out), `unitPrice` (`{ cents, per: 'kg' | 'l' | 'piece' }`) and `comparable`. Both are computed when a Listing is read (`src/features/catalogue/pack-size.ts`, `listingPackSize`), not stored, so improving the parser needs no migration.

- Reads g/kg/ml/cl/l and stuks in the spellings Checkjebon uses (`gr.`, `GRM`, `KILO`, `Mililiters`, `lt`, `ST`, `330GR`…), Dutch decimal commas, nested multipacks (`4 x 6 x 330 ml`) and packaging notes (`• Zonder doos`, `- met doos`).
- An empty size string falls back to a size at the very end of the name (Jumbo: `… Roomboter 250 g`).
- If the name's size and the size string are both mass, or both volume, and they disagree (Jumbo's `8 x 1.5 liter` case named `… 1,5 L`), the Pack size is unknown.
- Anything else (`per stuk`, `ca. 500 g`, `los per kilo`, `2 pers | 30 min`, `20 wasbeurten`, `. CL`, empty) gives `packSize: null`, `unitPrice: null`, `comparable: false`. The Listing still appears in search, marked "not comparable".

## Baseline catalogue import

`POST /api/catalogue/import` (or `npm run import:baseline`) upserts one Listing per Store entry and returns `{ listings, created, updated }`. Re-running it creates no duplicates. If the download fails, nothing is written and the API answers 502 (the CLI exits with code 1).

Each import is also recorded in `baseline_imports`. A Listing that the latest import left out is no longer sold by its Store, so Validation does not offer it (`isSoldNow` in `src/features/catalogue/products.ts`).

Each import also records one Price history point per Listing for the day. The day is the calendar day in Europe/Amsterdam, taken from the injected clock. A second import on the same day replaces that day's point, so the latest price wins and nothing is duplicated. `GET /api/listings/:id/price-history` returns `{ points: [{ date: 'YYYY-MM-DD', priceCents }] }`, oldest first (`src/features/catalogue/price-history.ts`).

Checkjebon does not publish every day (gaps of 2 to 5 days happen). On those days the import records the unchanged prices again under the new date, so a point means "the price seen on that day", not "the price changed that day".

### Daily import on the Pi

The import runs as a systemd timer. The units are in `deploy/systemd/`. The timer fires at 08:00 Amsterdam time, after Checkjebon's usual 06:30 to 07:30 update, with up to 10 minutes of random delay. If the Pi was off at 08:00, it runs at the next boot. A failed run is retried every 20 minutes, up to 3 times. Each run downloads the dataset once over a plain request with an identifying User-Agent and no proxies (ADR-0001). The import and the server share the SQLite file (WAL mode, 30 s busy timeout).

```sh
# on the Pi, from the checkout (edit User= and WorkingDirectory= in the .service first if they differ)
sudo cp deploy/systemd/nl-shopping-assist-import.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nl-shopping-assist-import.timer

systemctl list-timers nl-shopping-assist-import.timer    # next run
sudo systemctl start nl-shopping-assist-import.service    # run it now (safe: idempotent per day)
journalctl -u nl-shopping-assist-import.service -n 20     # last result, e.g. "63102 Listings (…)"
```

`DATABASE_PATH` in the service must point at the same database as the server. The `node` on the service's `PATH` must be 22.18 or later. If it is installed through nvm, put its absolute path in `ExecStart=` instead of `/usr/bin/env node`.

## Store brands

A Store brand Listing is a Store's own label (GLOSSARY: Store brand item). It is pinned to its Store, never compared and never matched. Ask `isStoreBrand(store, name)` in `src/features/catalogue/store-brand.ts`; do not re-derive it.

- It is true when the name starts with one of that Store's labels in `STORE_BRAND_LABELS`, as a whole word or phrase, ignoring case: AH `AH …` (covers `AH Biologisch`, `AH Terra`, `AH Excellent`), Jumbo `Jumbo …` / `Jumbo's …`, Dirk `1 de Beste`, `Bio+`, `G'woon`, Vomar `Vomar`, `G'woon`, and Lidl's labels (`Milbona`, `Pilos`, `Cien`, …).
- Labels are per Store: `AH …` sold at Jumbo would not count. Add labels to the list as they turn up.
- It cannot see own labels with no brand in the name (most of Lidl: `Verse halfvolle melk`). The shopper marks those by hand when adding them to the List (`kind: 'store_brand'`), so for an Item, `kind` is the source of truth, not `isStoreBrand`.
- The Matcher must skip every Listing for which `isStoreBrand` is true.

## Running List

One shared List, no login (ADR-0003). Page: `public/list.html` (type to get autocomplete and tap to add, tick "Store brand" for an own label the app doesn't recognise, tap an Item's name to swap its variant, "+ fallback" to pick a fallback Product the same way, − / + quantity, × to remove). Code: `src/features/list/`.

| request | does |
|---|---|
| `GET /api/list` | `{ items }`, oldest first |
| `POST /api/list/items` `{ listingId, quantity?, kind? }` | adds the Listing (quantity defaults to 1); if it is already on the List its quantity goes up. `kind` defaults to `'store_brand'` when `isStoreBrand` recognises the Listing, otherwise `'product'`; pass `'store_brand'` to mark an unrecognised own label. 201 with the Item; 400 for an unknown Listing, a bad quantity or kind, or `kind: 'product'` on a recognised Store brand Listing |
| `GET /api/list/autocomplete?q=…` | `{ suggestions }`: up to 8 candidate Products (Listings plus `previouslyAdded`) |
| `PATCH /api/list/items/:id` `{ quantity?, fallbackListingId? }` | at least one. Sets the quantity (whole number 1–99) and/or the fallback Product (`null` clears it). All or nothing: 400 if either part is invalid |
| `PUT /api/list/items/:id/product` `{ listingId }` | swaps the Item's Listing for another variant, keeping its quantity. If that variant is already on the List, the two Items combine into that one. Swapping to a recognised Store brand Listing makes it a Store brand item; a Store brand item stays one only when swapped within its own Store. 400 for an unknown Product, 404 if the Item is not on the List |
| `DELETE /api/list/items/:id` | takes the Item off the List (204; 404 if not on it) |

An Item is discriminated on `kind`:

- `{ id, kind: 'product', product, fallback, quantity, addedAt }`: a chosen Product, compared across Stores. `fallback` is the Product to take if `product` isn't available (e.g. 1 L instead of 1,5 L), or `null`.
- `{ id, kind: 'store_brand', store: { code, name }, listing, quantity, addedAt }`: a Store brand item, bought at `store` only. It has no fallback.

`product`, `fallback` and `listing` are each `{ listingId, name, sizeText, packSize, store, priceCents, url }`. Until Matching introduces Products, a Listing stands in for its Product. A fallback must be a different Listing from the chosen one, and not a Store brand Listing; a Store brand item can't have one (all 400). Swapping an Item to its fallback, or into a Store brand item, drops the fallback.

Removed Items stay in the `items` table with `removed_at` set, so autocomplete can rank earlier Items first (#12). Other features should read the List through `listItems()` in `src/features/list/running-list.ts`, and switch on `kind` (a Store brand item has no `product`).

### Autocomplete

`GET /api/list/autocomplete` runs the same fuzzy search as `/api/search` (no LLM, ADR-0004), then puts every matching Product that has ever been an Item (on the List now, removed or bought) ahead of all other results, keeping search order within each group. It returns the top 8. An unbranded description such as `melk bio` gives candidate Products across brands, and the shopper picks one exact variant (brand, bio or not, Pack size) to add. The query is matched against Dutch catalogue names, so `milk` does not find `melk`. A Product that was swapped away no longer counts as added before.

## Validation and Trips

Page: `public/trip.html` (the List page's "Validate the List" button opens it; the Trip tab shows the latest Trip). Code: `src/features/trips/`.

| request | does |
|---|---|
| `POST /api/trips` | Validation: refreshes prices live (best effort), snapshots the List into a new draft Trip and returns it (201). It replaces an earlier unconfirmed draft, but never a confirmed Trip. 409 if the List is empty |
| `GET /api/trips/:id` | the Trip (404 if there is none) |
| `GET /api/trips/latest` | the most recently created Trip (404 before the first Validation) |
| `POST /api/trips/:id/confirm` | freezes the plan and makes the Store lists. 409 if the Trip is not a draft |

A Trip is `{ id, status: 'draft' | 'confirmed', createdAt, confirmedAt, items, notMatched, storeLists, totalCents }`:

- `items`: one per Item that can be bought, `{ itemId, name, quantity, best, reason, options }`. `best` is the assigned option, `reason` is why it went there (`'cheapest'` or `'store_brand'`), and `options` are all options, best first.
- An option is `{ listingId, store, name, packSize, unitPrice, comparable, priceCents, effectivePriceCents, product: 'chosen' | 'fallback', offer, url }`. `priceCents` and `unitPrice` are the shelf price; `effectivePriceCents` is what the quantity costs with `offer` applied. `offer` is `{ description, mechanism, validFrom, validUntil, loyaltyCard }` or `null` (see Offers).
- `notMatched`: `{ itemId, name, quantity }` for each Item that no Store sells now. The page links each one to the List in swap mode (`/list.html?swap=<itemId>`) to pick a substitute.
- `storeLists`: one per Store with something to buy, in Store order, as `{ store, items: [{ itemId, name, quantity, option }], totalCents }`. It is empty while the Trip is a draft.

### The model

- **Draft**: `trips` holds the Trip, and `trip_items` holds the List's Items with their quantities at the moment of Validation. Nothing else is stored. Each time a draft is shown, the comparison engine replans it from current prices. Trip-scoped choices (a rejected option or excluded Store in #19, an accepted Upsize suggestion in #20, a raised quantity in #23) should be stored as more Trip inputs, so the next replan respects them.
- **Confirmed**: each `trip_items` row stores the assignment that was shown: `listing_id`, `store`, `product`, `price_cents`, `effective_price_cents` and the `offer` (JSON), so the Store list still shows the Offer after it ends. These are NULL for a not matched Item. Store lists are read from these columns, so later imports do not change them. The Items stay on the List until bought. #17 adds ticking, the `'closed'` status (already allowed by the schema) and returning unticked Items to the List.
- `trips.id` is `AUTOINCREMENT`, so the id of a discarded draft is never reused.

### The comparison engine

`src/features/trips/comparison-engine.ts` is deterministic and does no I/O. `trips.ts` loads everything it needs and calls `planTrip({ items, offers })`, where `offers` are the Offers running today by Listing id. Because a draft depends on today's Offers, `getTrip` and `latestTrip` take the clock: `getTrip(db, clock, tripId)`. Like the Matcher, it is tested through the API, not as its own seam. The engine has two stages:

1. `compareItem`, per Item. The candidate Listings become options, each priced with that Listing's best running Offer for the quantity (`bestOffer` in `effective-price.ts`), ranked by Effective price, then by Store order (`STORE_CODES`), then by Listing id. All options for the chosen Product come before all options for the fallback Product. So the fallback is used only when no Store sells the chosen Product (or, after #19, when every option for it has been rejected).
2. `assignStores`, over the whole Trip. Each Item takes its best option, or is not matched if it has none. A Store brand item has only its own Listing, so it goes straight to its Store with reason `'store_brand'`, or is not matched when that Store no longer sells it.

An engine Item is `{ itemId, kind, quantity, productListings, fallbackListings }`, built by `toEngineItem` in `trips.ts`:

- `productListings` comes from `productListings(db, listingId)` in `src/features/catalogue/products.ts`. Before Matching it is the Item's own Listing, or nothing if that Listing is no longer sold. #14 changes only that function, to return the matched Listings at every Store.
- `fallbackListings` is `productListings` of the Item's fallback Product, or empty when it has none.
- A Store brand item gets only its own Listing at its own Store (while sold), and no fallback.

Where the remaining tickets slot in:

| ticket | change |
|---|---|
| #18 Store assignment rules | add `rules` (move threshold, Store cap) to `PlanInput`, and replace `assignStores`. It already sees every Item at once. Add reasons such as staying at a main Store |
| #19 rejections and exclusions | add `excludedStores` and per-Item rejected Listing ids to `PlanInput`, and have `rank` drop them, so the next best option moves up. Store them on the Trip |
| #20 / #23 suggestions | add a stage after `compareItem` that attaches `suggestions` to an assignment. A larger Pack size is just another candidate Listing |
| #21 hand-entered prices | give them to the engine as ordinary candidate Listings |
| #22 Offers | done: `PlanInput.offers`, and every option carries its `offer` |

### Live refresh

Validation calls `refreshListingsLive(deps, refs)` (`src/features/trips/live-refresh.ts`) with the List's Listings before it plans. For now it does nothing. #24 fills it in by calling `refreshFromConnector(deps, connector, refs)` (`src/features/offers/connector-refresh.ts`) for each of `deps.priceSources.connectors`: the same refresh the daily Offer fetch uses. A failure is logged and Validation carries on with the last known prices.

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
| `loyaltyCard` | `'bonuskaart'`, `'lidl_plus'` or `null`. The household carries both, so tagged Offers count |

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
- `n_plus_m_free`: each full group of `buy + free` costs `buy` items; the rest pay shelf price. 1+1 for one item costs the shelf price (the free one is not counted: suggesting the extra is #23).
- `nth_item_percent_off`: every `nth` item is `percentOff` cheaper; the total is rounded to the nearest cent once (2 × €2.29 at 2e halve prijs = €3.44).
- `n_for_price`: each full bundle costs `priceCents`; the rest pay shelf price.

If a Listing has more than one running Offer, the one cheapest for the quantity is used.

### Storage and the daily Offer fetch

- `offers` table: one row per Offer, mechanism as JSON. `runningOffers(db, clock)` / `runningOffersByListing` (`offers.ts`) return only Offers whose window contains today's household day by the injected clock, so expired Offers are ignored without being deleted.
- `refreshFromConnector(deps, connector, refs)` (`connector-refresh.ts`): for the refs at the Connector's Store, calls `fetchListings(refs)` then `fetchOffers(refs)`, then in one transaction upserts each Listing at its fetched price, records it as the day's Price history point (latest wins, as for the import), and replaces those Listings' Offers with the ones returned. A Connector that throws writes nothing.
- `POST /api/offers/fetch` (`fetchOffersDaily`, also `npm run fetch:offers`): runs `refreshFromConnector` for each Connector in turn, with the household's Listings: every Listing ever put on the List as a chosen or fallback Product (removed and bought Items too), expanded through `productListings` to their matches. Returns `{ connectors: [{ store, ok: true, listings, offers } | { store, ok: false, error }] }`. A failing Connector does not stop the others and keeps its last prices and Offers. Safe to re-run.
- `GET /api/offers`: `{ offers: [{ listingId, store, name, priceCents, description, mechanism, validFrom, validUntil, loyaltyCard }] }`, the Offers running today, by Listing id.

On the Pi, the fetch runs as a systemd timer at 08:30 Amsterdam time, after the Baseline catalogue import. Install it as for the import:

```sh
sudo cp deploy/systemd/nl-shopping-assist-offers.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nl-shopping-assist-offers.timer
journalctl -u nl-shopping-assist-offers.service -n 20     # e.g. "ah: 37 Listings, 6 Offers"
```

## Connectors

A Connector (ADR-0001) is a `PriceSource` for one Store, in `src/price-sources/<store>/`. #26 Jumbo, #27 Dirk and #28 Lidl follow the AH Connector:

1. **`<store>-parser.ts`, pure.** Raw response text in, `{ listings: SourceListing[], offers: SourceOffer[] }` out. Map the Store's promotions onto the four mechanisms here, and nowhere else. Use the Store's structured fields where it has them, not display text. Use the same `storeListingId` the Baseline catalogue derives for that Store (see the price source interface), so the Connector updates the Listing already there instead of adding a second one. Tested on recordings (Seam 2), including one with an Offer.
2. **`<store>-connector.ts`, HTTP.** `class XConnector implements Connector`, with `store`. Every request goes through one `PoliteHttp` per Connector, passed in through the constructor (default `new PoliteHttp()`). It sends one request at a time, at least 1 s apart, over a plain connection: no proxies, nothing that gets around bot protection. Tested with a fake `fetch` answering recordings.
3. **`fetchListings(refs)` then `fetchOffers(refs)`** are called back to back for the same refs by `refreshFromConnector`. If one response carries both (as at AH; likely at Dirk, Jumbo and Lidl too), keep it in `fetchListings` and use it up in the next `fetchOffers` for the same refs, so a refresh costs one request per batch. Ignore refs of other Stores and ids that aren't yours. Return only what was asked for.
4. **`healthCheck()`**: one cheap real request (#25).
5. **Wire it** into `connectors` in `productionDeps()` (`src/config.ts`). The daily Offer fetch and (after #24) live refresh then include it with no other change.

### AH Connector

`src/price-sources/ah/`. AH mobile API (`api.ah.nl`); reference gwillem/appie-go.

- **Token**: `POST /mobile-auth/v1/auth/token/anonymous` with `{"clientId":"appie-ios"}`, sent with the AH app's headers (`ah-connector.ts`). It is kept in memory and replaced once on a 401 (it lasts about 7 days). Anonymous means national prices and national Bonus only, never personal Bonus.
- **Listings and Offers**: `GET /mobile-services/product/search/v2/products?ids=…&sortOn=INPUT_PRODUCT_IDS`, 50 ids per request. `storeListingId` is `wi<webshopId>`, as in the Baseline catalogue. AH's Bonus pages list groups without product ids, so `fetchListings()` and `fetchOffers()` without refs return nothing.
- **Search**: `GET /mobile-services/product/search/v2?query=…`, without sponsored products.
- **Health check**: a new token, then product 3834; ok if it has a `priceBeforeBonus`.
- **Prices**: the Listing's price is `priceBeforeBonus` (the shelf price, always present). `currentPrice` is set only when a Bonus changes the single-item price, and is **null for multi-buy Bonuses** (1+1, 2e halve prijs, 2 voor €X), which is why the Effective price is computed. The Unit price comes from `salesUnitSize`, as for every Store, not from `unitPriceDescription`, which is null on some Bonuses.
- **Mechanism**: read from `discountLabels[].code`, not from the `bonusMechanism` text, whose casing and wording vary: `DISCOUNT_X_PLUS_Y_FREE` (`count`, `freeCount`), `DISCOUNT_ONE_HALF_PRICE` (`count`), `DISCOUNT_X_FOR_Y` (`count`, `price`), `DISCOUNT_FIXED_PRICE` (`price`), `DISCOUNT_PERCENTAGE` and `DISCOUNT_AMOUNT` (`currentPrice`, or computed), `DISCOUNT_BONUS` (`currentPrice`). Only `promotionType: NATIONAL` counts. Online-only bundles (`DISCOUNT_BUNDLE`, `AHONLINE`), permanent "volume voordeel" multipacks (`DISCOUNT_BUNDLE_BULK`, until 2999-12-31) and `Feestfavoriet` are not Offers. Every AH Offer is tagged `bonuskaart`.
- Recordings: `test/recordings/ah-*.json` (week 50, 2026). `ah-search-n-voor-x.json` includes sponsored products.

