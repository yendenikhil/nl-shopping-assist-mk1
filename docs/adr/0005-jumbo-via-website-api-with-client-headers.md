# Jumbo via the website's GraphQL API, sending the site's own client headers

ADR-0001 planned a Jumbo Connector on the Jumbo mobile API, and said fetching stays polite with "no getting around bot protection". The mobile API is gone: `mobileapi.jumbo.com` answers 404 on every version we tried (v17 to v20), and other projects report the same since August 2026. Without a Connector Jumbo has only Baseline catalogue prices and no Offers. On 2026-12-09 the owner decided to build the Jumbo Connector on the website's own GraphQL API, `POST https://www.jumbo.com/api/graphql`, **sending the headers the Jumbo website's own client sends**. This is a deliberate, narrow deviation from ADR-0001's stance.

## Why this is a deviation

The endpoint answers an Apollo CSRF-prevention error unless the request carries the web client's Apollo headers. Sending them is a way of identifying as the site's own front end, which is not what ADR-0001 meant by plain polite fetching. We accept that, for Jumbo only, because it is the one live route to Jumbo Offers, and the household cannot compare Jumbo promotions any other way. Observed on 2026-12-09: ten requests, all answered 200 with JSON, no challenge, no block. `robots.txt` does not disallow `/api/`.

## Exactly what is sent

Every request is `POST https://www.jumbo.com/api/graphql` with these headers and no others (`JUMBO_HEADERS` in `src/price-sources/jumbo/jumbo-connector.ts`, asserted by a test):

```
content-type: application/json
accept: application/json
apollographql-client-name: JUMBO_WEB-search
apollographql-client-version: master
user-agent: nl-shopping-assist/0.1 (personal household use)
```

The first four are what the endpoint needs. The User-Agent is ours and says so: we do not present a browser's. Cookies the site sets are not stored or sent back. Requests go through `PoliteHttp`: one at a time, at least 1 s apart, 8 s timeout. Volume is low: the daily Offer fetch and live refresh ask about the Listings of the Products on the List (its Watches; up to 20 products per request), the daily health check is one search, and the daily Offer folder fetch (#59) is one `promotions` query (the one the website's own aanbiedingen page is built from; no price, category or page walk).

## What we still refuse

- Proxies, VPNs, rotating addresses.
- Solving or bypassing a challenge, captcha or block page, and any retry loop around one.
- Faking a browser fingerprint: no browser User-Agent, no `Origin`/`Referer` or `sec-fetch-*` headers made up to look like a page, no headless browser, no TLS impersonation.
- Credentials, accounts, personal or loyalty-account offers.
- Crawling: no category walks, no paging through the assortment, no website keyword search pages (those are disallowed by `robots.txt`; the GraphQL search is only used for a user's own search and the health check).
- Raising the rate: never below 1 s between requests.

## If Jumbo blocks us

A 403, 429, challenge page, non-JSON answer or GraphQL error makes the Connector throw. The existing "Connector broken" status and warning then appear, and Jumbo falls back to its Baseline catalogue price with its date. Nothing more is done automatically: no retry, no escalation. If the block persists the owner decides whether to stop. Stopping is the expected response to a block, not an engineering problem to solve.

## How to revert

Remove `new JumboConnector()` from `connectors` in `productionDeps()` (`src/config.ts`). Jumbo then has only the Baseline catalogue; the daily fetch, live refresh and health check all skip it. To remove the code: delete `src/price-sources/jumbo/`, `test/price-sources/jumbo-*.test.ts`, `test/support/fake-jumbo.ts` and `test/recordings/jumbo-*.json`. Nothing else depends on it. Then mark this ADR superseded.

## Consequences

- Jumbo Offers and live prices depend on an undocumented web API, and on the `master` client version header staying accepted. It may break at any time; the health check is how we find out.
- Promotions marked "Alleen online" are not Offers (they do not apply in the shop), nor are delivery deals. Folder promotions marked "Alleen in de slijterij" are left out too: they apply in a separate liquor shop, as AH's Gall & Gall does (#59).
- ADR-0001's no-bot-protection rule still holds for every other Store.
