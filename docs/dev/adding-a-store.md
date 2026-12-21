# Adding a Store

A new Store is considered only after an issue, and nothing is promised ([CONTRIBUTING.md](../../CONTRIBUTING.md)). This guide is for writing the Connector once that is agreed, and for reading the code of an existing one. The existing Connectors (`src/price-sources/ah/`, `jumbo/`, `dirk/`, `vomar/`) are the examples; [how-it-works.md](how-it-works.md#connectors) describes each.

## The Connector interface

A Connector is the price source for one Store. The interface is in `src/price-sources/price-source.ts`, and the rest of the app depends on that file only. A `Connector` has:

- `store` (a Store code) and `batchSize` (how many Listings a Price check asks about at once).
- `search(query)`, `fetchListings(refs)`, `fetchOffers(refs)`: Listings and Offers as `SourceListing` and `SourceOffer`.
- `healthCheck()`: one cheap real request proving the Connector still works.
- Optionally `fetchOfferFolder()` (the Store's whole Offer folder, national Offers only) and `fetchRange(known, soldWithoutPrice)` (the whole refreshable range, for the Catalogue refresh; complete or it rejects). `knownListingsOnly` marks a Store whose range may not be crawled.

A Connector signals failure by throwing: `StoreBlockedError` when the Store refused (a 403 or 429, a challenge page, an answer with no data where there certainly is some), `StoreNetworkError` when it could not be reached. It never returns partial data to hide a failure. `src/price-sources/store-answers.ts` tells the two apart.

Promotions are mapped onto the four Offer mechanisms (`straight_price`, `n_plus_m_free`, `nth_item_percent_off`, `n_for_price`) in the parser and nowhere else. Personal and online-only Offers are never returned.

## Parser purity

Each Store has two files:

1. **`<store>-parser.ts`, pure.** A raw answer (text) in, Listings and Offers out. No network, no clock, no database, no module state. Use the Store's structured fields, not display text, and keep `storeListingId` stable (it is how a Listing is recognised again). A product with no name or no price is left out.
2. **`<store>-connector.ts`, HTTP.** Builds the requests and hands the answers to the parser. Every request goes through one `PoliteHttp` per Connector (`src/price-sources/polite-http.ts`): one at a time, at least 1 s apart, 8 s time-out, over a plain direct connection. No proxies, no retry loops, nothing that gets around bot protection.

## Recordings

Tests of both run on real answers, never the network ([development.md](development.md#test)). Save a real answer from the Store in `test/recordings/<store>-<what>.json` (trimmed, nothing personal), test the parser on it (see `test/price-sources/vomar-parser.test.ts`), and test the Connector with a fake `fetch` that answers with recordings, a `FakeClock` and a `sleep` that advances it, checking the 1 s spacing and the headers (see `test/price-sources/vomar-connector.test.ts`). Record the odd answers too: a product the Store no longer has, an error answer, a block page.

## The identity rule

[ADR-0009](../adr/0009-how-connectors-identify-themselves.md) is the rule every Connector follows:

- The User-Agent is `USER_AGENT` from `src/price-sources/user-agent.ts`: this app, its version and the repo. Nothing else, and nothing about the household.
- A Connector never claims to be another program, device or website.
- A header or value that belongs to the Store's own app or site is sent only when the interface does not answer without it, and is then listed in ADR-0009's table. Otherwise it is not sent.
- A Store that answers only to its own app or site has blocked us. The borrowed identity is not put back, and a contribution that does so is not accepted. A block is not worked around either ([ADR-0007](../adr/0007-weekly-catalogue-refresh-from-each-store.md)).

Adding a Store therefore also means adding a row to ADR-0009's table (or a new ADR), and asking only what the Stores' terms and ADR-0010's limits allow.

## Wiring it in

Besides the two files and their tests, the Store has to be known in a few places. Search the repo for `vomar` to find them all; today they are:

- `src/stores.ts`: `STORE_CODES`, the display order and `STORE_OFFERS_PAGE`.
- A migration adding the Store's row to the `stores` table (see Migrations in [how-it-works.md](how-it-works.md#migrations)).
- `src/config.ts`: add the Connector to `connectors` in `productionDeps()`, with its own `http(...)` (this is what makes it ask through the shared request ledger).
- `src/features/catalogue/store-brand.ts` (its own-label names), `src/features/catalogue/refresh-log.ts` (the expected fill time) and `src/cli/refresh-catalogue.ts`.
- The frontend: the Store badge in `public/styles.css`, the order in `public/trip.js`, and where `public/settings.html` lists Stores.
- The fake Connector helpers in `test/support/`, if a test needs one, and the tests that list every Store.

Then update [how-it-works.md](how-it-works.md) and [GLOSSARY.md](../../GLOSSARY.md) if it changes what they say, and run `npm run check`.
