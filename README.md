# NL Shopping Assist

A household grocery List with cross-Store price comparison, for one household, running on a Raspberry Pi and reached over Tailscale (ADR-0003). Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`. Spec: issue #1.

## Run it

Needs Node.js 22.18 or later. Node runs the TypeScript directly, so there is no build step. SQLite is Node's built-in `node:sqlite`, so nothing native has to compile on the Pi.

```sh
npm install
npm run dev        # API + phone frontend + SQLite on http://localhost:3000, restarts on change
npm run check      # typecheck + full test suite (what must stay green)
```

Other scripts: `npm test` (tests only), `npm run test:watch`, `npm run typecheck`, `npm start` (no watch, for the Pi).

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
deploy/systemd/             Pi units: daily Baseline catalogue import timer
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
    price-source.ts         THE price source interface (+ PriceSources wiring type)
    checkjebon/             Baseline catalogue: parser + PriceSource implementation
  features/<area>/          one folder per feature area (catalogue, list, matching, …)
    routes.ts               <area>Routes(deps): Hono router
    *.ts                    the feature's logic and persistence
  cli/                      one-off commands (import-baseline.ts)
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
| `fetchOffers()` | Offers running now (the Baseline catalogue has none) |
| `healthCheck()` | one cheap real request: `{ ok: true }` or `{ ok: false, error }` |

The app receives its sources as `deps.priceSources` (`PriceSources` in the same file; add Connectors there). Nothing outside `src/price-sources/` and `src/config.ts` imports a concrete source. Prices are integer euro cents throughout.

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
- `aListing({ name, ...overrides })` fills in defaults, so a test only spells out what it cares about.
- To run the real Checkjebon code over a recording, pass `baseline: new CheckjebonPriceSource({ download: async () => readRecording('checkjebon-sample.json') })`.

**Seam 2, Connectors and parsers.** Raw recorded response in, Listings and Offers out (see `test/price-sources/checkjebon-parser.test.ts`). Put recordings in `test/recordings/` and load them with `readRecording(fileName)`. Tests never touch the network.

## Search

`GET /api/search?q=…` searches the names of every Store's Listings, which covers brands because the brand starts the name. Matching ignores case, accents and punctuation (`calve` finds `Calvé`, `coca-cola` finds `Coca cola`). Every query word must match a word in the name: exactly, as the start of a word, inside a word, or with one typo (two for words of 8 or more letters; not within the first three letters). Results are ranked by match quality, then shorter name, then price, and capped at 50.

The response is `{ results, products }`. `results` is the ranked Listings. `products` groups the same Listings by Product, in the order each Product first ranks: `[{ productId, name, listings }]`. Each group holds **all** of that Product's Listings, cheapest first, including Listings at other Stores whose names did not match the query (Lidl's `Campina halfv. melk` appears when you search `halfvolle`). A Store brand Listing is a group of its own with `productId: null`. The search page shows these groups.

## Pack size and Unit price

Every Listing the API returns carries `packSize` (`{ amount, unit: 'g' | 'ml' | 'piece', text }`, the total with multipacks multiplied out), `unitPrice` (`{ cents, per: 'kg' | 'l' | 'piece' }`) and `comparable`. Both are computed when a Listing is read (`src/features/catalogue/pack-size.ts`, `listingPackSize`), not stored, so improving the parser needs no migration.

- Reads g/kg/ml/cl/l and stuks in the spellings Checkjebon uses (`gr.`, `GRM`, `KILO`, `Mililiters`, `lt`, `ST`, `330GR`…), Dutch decimal commas, nested multipacks (`4 x 6 x 330 ml`) and packaging notes (`• Zonder doos`, `- met doos`).
- An empty size string falls back to a size at the very end of the name (Jumbo: `… Roomboter 250 g`).
- If the name's size and the size string are both mass, or both volume, and they disagree (Jumbo's `8 x 1.5 liter` case named `… 1,5 L`), the Pack size is unknown.
- Anything else (`per stuk`, `ca. 500 g`, `los per kilo`, `2 pers | 30 min`, `20 wasbeurten`, `. CL`, empty) gives `packSize: null`, `unitPrice: null`, `comparable: false`. The Listing still appears in search, marked "not comparable".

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
- `auto`: linked by the import. The Listing's `product_id` is that Product.
- `pending`: the Matcher's best candidate scored at least `REVIEW_THRESHOLD` (0.6) but could not be auto-linked: the score was below `AUTO_LINK_THRESHOLD` (0.9), or the Pack size or attributes differ, or one is unknown. The Listing keeps its own Product. `differences` (JSON) says why: `[{ kind: 'packSize', listing, candidate } | { kind: 'attributes', listing, candidate } | { kind: 'ean' }]`.
- `confirmed` / `rejected`: the user's remembered decision. Matching never proposes a rejected (Listing, Product) pair again.

**For the review queue (#15).** List `pending` Matches. To confirm one, move the Listing to the candidate Product (`UPDATE listings SET product_id`), set the Match to `confirmed`, and delete the Listing's old Product if it has no Listings left. Keep "at most one Listing per Store" true. To reject, set `rejected`.

**Upsize suggestions.** Products with the same `good_key` (brand + name words + attributes, without the Pack size) are the same good in different Pack sizes. For example, Calvé Pindakaas 350 g and 650 g share one `good_key`. `otherPackSizeListings(db, productId)` in `src/features/catalogue/products.ts` returns their Listings that are sold now (see Validation and Trips, Suggestions).

**For Validation (#16).** A Product's Listings across Stores are `findListingsOfProducts(db, [productId])` in `src/features/catalogue/listings.ts`. A List Item stores a Listing id, so its Product is `listing.productId`.

### When matching runs

At the end of each Baseline catalogue import, in the same transaction (`matchUnmatchedListings`, `src/features/matching/products.ts`). Only Listings without a Product are considered. A Listing keeps its Product on later imports, even if its name changes. A new Listing is compared only with Products of the same brand that have no Listing at its Store yet:
1. If both have an EAN and they are equal, it joins that Product. Listings with different EANs are never auto-linked. `SourceListing.ean` is optional; Checkjebon has none, but Connectors may.
2. Otherwise, if the best-scoring candidate passes `isAutoLink`, it joins that Product (an `auto` Match).
3. Otherwise it founds a new Product. A `pending` Match is recorded when the best candidate scored at least 0.6.

A Listing must agree with **every** Listing already on the Product: the lowest score counts, and so does any difference. On the full Checkjebon dataset (63k Listings), matching takes about 5 s. It auto-links about 3,700 Listings, giving about 3,100 Products sold at more than one Store, and queues about 6,800 pending Matches.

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

The score is 0.25 × same brand, plus 0.5 × name-word similarity, plus 0.25 × identical Pack size. Name-word similarity is Dice over words. A one-letter typo, or a truncated **last** word (Lidl), counts as nearly equal. When both names have words the other lacks (`latte caramel` / `latte macchiato`), the similarity is multiplied by 0.8. Extend the attribute and abbreviation tables when real names need them.

Known limits:
- Lidl own labels with no brand in the name cannot be recognised, so they are matched like branded goods. They seldom pass, because their first word is not a brand.
- A different flavour that only adds words (`Coca-Cola Zero` / `… Zero Cherry`) scores 0.83, so it goes to review instead of being auto-linked.
- Jumbo names like `… 1L Pak` with an empty size string have no Pack size, so they are never auto-linked.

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
| `DELETE /api/list/items/:id/rejected-suggestions` | Item settings: forgets the suggestions rejected for the Item, so they can be made again. Returns the Item (404 if not on the List) |
| `DELETE /api/list/items/:id` | takes the Item off the List (204; 404 if not on it) |

An Item is discriminated on `kind`. Both kinds also carry `rejectedSuggestions`: how many suggestions the shopper turned down for it (the List page shows "N suggestions turned down · reset").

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
| `POST /api/trips/:id/items/:itemId/suggestions/:suggestionId/accept` | takes the suggestion for this Trip only and returns the Trip. 404 unless the draft is making that suggestion for that Item now; 409 if the Trip is not a draft |
| `POST /api/trips/:id/items/:itemId/suggestions/:suggestionId/reject` | remembers the rejection on the Item and returns the Trip. Same 404 / 409 |

A Trip is `{ id, status: 'draft' | 'confirmed', createdAt, confirmedAt, items, notMatched, storeLists, totalCents }`:

- `items`: one per Item that can be bought, `{ itemId, name, quantity, best, reason, options, suggestions, acceptedSuggestions }`. `best` is the assigned option, `reason` is why it went there (`'cheapest'` or `'store_brand'`), and `options` are all options, best first.
- An option is `{ listingId, store, name, packSize, unitPrice, comparable, priceCents, effectivePriceCents, product: 'chosen' | 'fallback', url }`. The Effective price is quantity × shelf price until Offers arrive (#22).
- `suggestions`: `{ id, kind, option, savingsCents }` per open suggestion (see Suggestions); `acceptedSuggestions` lists the ids accepted for this Trip, which `best` already reflects. Both are empty once the Trip is confirmed.
- `notMatched`: `{ itemId, name, quantity }` for each Item that no Store sells now. The page links each one to the List in swap mode (`/list.html?swap=<itemId>`) to pick a substitute.
- `storeLists`: one per Store with something to buy, in Store order, as `{ store, items: [{ itemId, name, quantity, option }], totalCents }`. It is empty while the Trip is a draft.

### The model

- **Draft**: `trips` holds the Trip, and `trip_items` holds the List's Items with their quantities at the moment of Validation. Nothing else is stored. Each time a draft is shown, the comparison engine replans it from current prices. Trip-scoped choices (a rejected option or excluded Store in #19, a raised quantity in #23) should be stored as more Trip inputs, so the next replan respects them. Accepted suggestions are one such input: `trip_accepted_suggestions`.
- **Confirmed**: each `trip_items` row stores the assignment that was shown: `listing_id`, `store`, `product`, `price_cents` and `effective_price_cents`. These are NULL for a not matched Item. Store lists are read from these columns, so later imports do not change them. The Items stay on the List until bought. #17 adds ticking, the `'closed'` status (already allowed by the schema) and returning unticked Items to the List.
- `trips.id` is `AUTOINCREMENT`, so the id of a discarded draft is never reused.

### The comparison engine

`src/features/trips/comparison-engine.ts` is deterministic and does no I/O. `trips.ts` loads everything it needs and calls `planTrip({ items })`. Like the Matcher, it is tested through the API, not as its own seam. The engine has three stages:

1. `compareItem`, per Item. The candidate Listings become options, ranked by Effective price, then by Store order (`STORE_CODES`), then by Listing id. All options for the chosen Product come before all options for the fallback Product. So the fallback is used only when no Store sells the chosen Product (or, after #19, when every option for it has been rejected).
2. `assignStores`, over the whole Trip. Each Item takes its best option, or is not matched if it has none. A Store brand item has only its own Listing, so it goes straight to its Store with reason `'store_brand'`, or is not matched when that Store no longer sells it. It returns `suggestions: []` on each assignment.
3. `suggest`, per assigned Item (`src/features/trips/suggestions.ts`): fills `suggestions` relative to the assigned option.

An engine Item is `{ itemId, kind, quantity, productListings, fallbackListings }`, built by `toEngineItem` in `trips.ts`:

- `productListings` comes from `productListings(db, listingId)` in `src/features/catalogue/products.ts`: the Listings of the Item's Product (`findListingsOfProducts` on `listing.productId`) at every Store that still sells it. A Store brand Listing has no Product, so it is just that Listing.
- `fallbackListings` is `productListings` of the Item's fallback Product, or empty when it has none.
- A Store brand item gets only its own Listing at its own Store (while sold), and no fallback.
- `otherPackSizeListings` and `rejectedSuggestions` (ids) feed the `suggest` stage (`withSuggestionInputs` in `trips.ts`).

Where the remaining tickets slot in:

| ticket | change |
|---|---|
| #18 Store assignment rules | add `rules` (move threshold, Store cap) to `PlanInput`, and replace `assignStores`. It already sees every Item at once. Add reasons such as staying at a main Store |
| #19 rejections and exclusions | add `excludedStores` and per-Item rejected Listing ids to `PlanInput`, and have `rank` drop them, so the next best option moves up. Store them on the Trip |
| #23 multi-buy Offer suggestions | add a `kind` to `suggestionsFor` in `suggestions.ts`, with ids like `multi_buy-<listingId>`. Rejections and the accept / reject / reset API work for any id unchanged; apply an accepted one in `withSuggestionInputs` (`trips.ts`), as the Upsize suggestion does |
| #21 hand-entered prices | give them to the engine as ordinary candidate Listings |
| #22 Offers | add the running Offers to `PlanInput`, and pass a Listing's Offer to `effectivePriceCents` (`effective-price.ts`), which every caller already uses |

### Suggestions

A suggestion proposes buying an Item another way that saves money. Each has a stable `id`, `<kind>-<subject>`. Accepting one is stored on the Trip (`trip_accepted_suggestions`) and changes only that Trip. Rejecting one is remembered on the Item (`item_rejected_suggestions`, `src/features/list/rejected-suggestions.ts`): the engine never makes a suggestion with that id for that Item again, until the Item's rejections are reset.

**Upsize suggestion** (`kind: 'upsize'`, id `upsize-<productId>`). For a compared Item whose assigned option is its chosen Product (not a fallback, not a Store brand item), with a known Pack size: a Listing of another Product with the same `good_key` and a larger Pack size in the same unit is suggested when its Unit price is at least 15% lower (`UPSIZE_MIN_UNIT_PRICE_DROP`) and it saves at least €0.50 (`UPSIZE_MIN_SAVINGS_CENTS`). Both are computed on Effective prices for the Item's quantity. `savingsCents` is what the same amount would cost at the assigned option's Unit price, minus the larger pack's Effective price. When several qualify, the one saving most is suggested, at any Store. Accepting it makes the larger Product the one compared across Stores for this Trip (the quantity stays the same); the List keeps the Item's own Product. A rejection is per larger Product, so an even larger pack can still be suggested.

### Live refresh

Validation calls `refreshListingsLive(deps, refs)` (`src/features/trips/live-refresh.ts`) with the List's Listings before it plans. For now it does nothing, because the Baseline catalogue is refreshed only by the daily import. The Connector tickets fill it in. A failure is logged and Validation carries on with the last known prices.

