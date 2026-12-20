# Jumbo via the website's GraphQL API, and its known Listings re-priced weekly

The Jumbo mobile API that the first design planned on is gone: `mobileapi.jumbo.com` answered 404 on every version we tried (v17 to v20). On 2026-12-09 the owner decided to build the Jumbo Connector on the website's own GraphQL API, `POST https://www.jumbo.com/api/graphql`, **sending the headers the Jumbo website's own client sends**. With the Catalogue no longer coming from Checkjebon (#72), Jumbo prices have to come from Jumbo too, so the owner also decided that **every Jumbo Listing the app knows is re-priced in the weekly Catalogue refresh** (#79). This ADR replaces the earlier one on this API, which allowed far less use.

## Why this is a deviation

**Corrected on 2026-12-20 (ADR-0009)**: Jumbo wants a client name, but not its website's: it answered a search that gave this app's own name. The website's headers described here go away with #96.

The endpoint answers an Apollo CSRF-prevention error unless the request carries the web client's Apollo headers. Sending them is a way of identifying as the site's own front end, which is not what plain polite fetching (ADR-0007) means. We accept that, for Jumbo only, because it is the one live route to Jumbo's prices and Offers. `robots.txt` does not disallow `/api/`.

## Exactly what is sent

Every request is `POST https://www.jumbo.com/api/graphql` with these headers and no others (`JUMBO_HEADERS` in `src/price-sources/jumbo/jumbo-connector.ts`, asserted by a test):

```
content-type: application/json
accept: application/json
apollographql-client-name: JUMBO_WEB-search
apollographql-client-version: master
user-agent: nl-shopping-assist/0.1 (personal household use)
```

The first four are what the endpoint needs. The User-Agent is ours and says so: we do not present a browser's. Cookies the site sets are not stored or sent back. Requests go through `PoliteHttp`: one at a time, at least 1 s apart, 8 s timeout.

## How much is asked

- **Weekly Catalogue refresh**: the known Listings by sku, 20 per request, about 770 requests (15,443 Jumbo Listings from Checkjebon). Nothing is walked to find products, so new Jumbo products do not come in this way.
- **A user's own search**: the GraphQL product search, first page only. Autocomplete asks it when the shopper pauses typing (#82), and keeps what it answers; this is how new Jumbo products come in. One request per pause, none for fewer than 3 characters, not again for the same text within 10 minutes, and none for an hour after a block.
- **Daily**: the Offer fetch and the Price check ask about the Listings of the Products on the List; the health check is one search; the Offer folder is one `promotions` query, the one the website's aanbiedingen page is built from.

## What we still refuse

- Proxies, VPNs, rotating addresses.
- Solving or bypassing a challenge, captcha or block page, and any retry loop around one.
- Faking a browser fingerprint: no browser User-Agent, no `Origin`/`Referer` or `sec-fetch-*` headers made up to look like a page, no headless browser, no TLS impersonation.
- Credentials, accounts, personal or loyalty-account offers.
- Crawling: no category walks, no paging through the assortment, no website keyword search pages (those are disallowed by `robots.txt`; the GraphQL search is only used for a user's own search and the health check).
- Raising the rate: never below 1 s between requests.

## The risk the owner accepted

About 770 requests in one run is far more than Jumbo has seen from this app, and may get it blocked. A block would not cost only the weekly refresh: **Jumbo's Offers and Price checks would be lost too**, since they come from the same API. The owner accepted that, for their own household, rather than leave Jumbo's prices to age. Who accepts it in other installations, and what happens if Jumbo objects in writing, is in ADR-0009.

## If Jumbo blocks us

The refresh stops at the first 403, 429, challenge page or unexpected answer: no further request is made and nothing is written, so Jumbo keeps the prices it had, with their date. The "Connector broken" status and warning appear. The scheduled refresh is not retried after a block: the scheduler leaves Jumbo until the next weekly run, while a network failure (no answer, HTTP 5xx) may be tried again the same night. The other requests listed above are still made: the daily health check and Offer fetch (which is run again, up to 4 tries a day, while any Store fails), Price checks, the live search (nothing new for an hour after a block it met itself), and a refresh run by hand or by an update. Nothing escalates. If the block persists the owner decides whether to stop. Stopping is the expected response to a block, not an engineering problem to solve.

## How to revert

To stop only the weekly re-pricing, remove `fetchRange` from `JumboConnector`: the refresh then refuses Jumbo, and everything else works as before. To stop using the API, remove `new JumboConnector()` from `connectors` in `productionDeps()` (`src/config.ts`): the refresh, the daily fetch, the Price check and the health check all skip Jumbo, which keeps the last prices it had. To remove the code: delete `src/price-sources/jumbo/`, `test/price-sources/jumbo-*.test.ts`, `test/features/catalogue/jumbo-refresh.test.ts`, `test/support/fake-jumbo.ts` and `test/recordings/jumbo-*.json`. Then mark this ADR superseded.

## Consequences

- Jumbo's prices and Offers depend on an undocumented web API, and on the `master` client version header staying accepted. It may break at any time; the health check is how we find out.
- A Listing Jumbo no longer returns is no longer sold.
- Promotions marked "Alleen online" are not Offers (they do not apply in the shop), nor are delivery deals. Folder promotions marked "Alleen in de slijterij" are left out too: they apply in a separate liquor shop, as AH's Gall & Gall does (#59).
- ADR-0007's no-bot-protection rule still holds for every other Store.
