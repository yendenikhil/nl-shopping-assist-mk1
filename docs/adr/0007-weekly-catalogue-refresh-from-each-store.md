# Weekly Catalogue refresh from each Store itself

No Dutch supermarket offers an official product API. **The Catalogue comes from each Store itself**: once a week, on Friday at 03:00 (Europe/Amsterdam), a Catalogue refresh fetches each Store's Listings and prices through that Store's Connector, on the unofficial app or web interfaces its own site or app uses. The Connectors also give the Offers and the prices of a Price check. This replaces the earlier decision, which took the Catalogue of every Store from the open Checkjebon dataset (github.com/supermarkt/checkjebon).

## Why Checkjebon was dropped

It stopped being reliable. On 2026-12-19 the AH, Dirk and Vomar prices in it had not changed since at least 10 September, and the file as a whole not since 12 December. In samples checked that day, 54 of 79 AH prices, 49 of 69 Dirk prices and 434 of 816 Vomar prices differed from the Store's own current price. It had only 887 of Vomar's roughly 6,400 products. No Store gets a second source in its place: a price that cannot be had from the Store ages, and says so.

## Why Lidl left the app

Lidl does not publish enough of its range on its own site, and the only other source, a third-party copy, was poor: cut-off names, implausible prices, and no price change in two months. A comparison on such prices sends the shopper to the wrong shop. Lidl is no longer a Store.

## How each Store is refreshed

| Store | What is asked |
| --- | --- |
| AH | Every category, then by id the known Listings no category returned |
| Dirk | The product ids of the sitemap and the known ones, then their prices by id |
| Vomar | The website's department list, then the products of each main group |
| Jumbo | The known Listings only, by id (ADR-0006): its range is never walked |

A refresh is all or nothing per Store: nothing is written until the whole answer is in, and an answer with fewer than 80% of the last refresh's Listings is refused. A failed refresh leaves that Store's prices as they were, and never stops the other Stores. A network failure is retried the same night.

## The app stops when a Store blocks it

A 403, a 429, a challenge or block page, or an answer without the data that is certainly there ends that Store's Catalogue refresh at once, and **the scheduled refresh is not retried**: the scheduler leaves the Store until the next weekly run.

Other requests still reach a Store that has blocked a refresh: the daily health check; the daily Offer fetch, which asks every Store and, while any Store fails, is run again every 20 minutes, 4 tries a day (and asks for a Store's Offer folder even when its Listings were just refused); a Price check; the live Jumbo search (which asks nothing new for an hour after a block it met itself); and a refresh run by hand or by an update. Requests go through `PoliteHttp`: one at a time, at least 1 s apart, no proxies, no rotating addresses, nothing that gets around bot protection (Plus was dropped from scope for this reason). How each Connector identifies itself, the few values it borrows from a Store, and what happens when a Store objects in writing are in ADR-0009. **Stopping is the expected response to a block, not an engineering problem to solve.** If a block persists, the owner decides what happens to that Store.

## Considered Options

- **Keep Checkjebon as a fallback for a failing Store**: would bring back stale prices that look current.
- **Paid aggregators (Apify)**: costly, and weak on Offers.
- **A daily refresh**: many times the requests for shelf prices that change weekly; the daily Offer fetch and the Price check already cover what the household buys.

## Consequences

- A Store's interface may change or be blocked at any time. Its last prices stay, dated by when the Store last gave them and marked stale after 14 days; "Connector broken" shows, and once the last successful refresh is more than 8 days old every page names the Store as one whose prices may be old.
- A daily check that each Connector still works is part of the design.
- A new install fills itself from the Stores, except Jumbo, which starts empty and gets Listings as the shopper searches.
