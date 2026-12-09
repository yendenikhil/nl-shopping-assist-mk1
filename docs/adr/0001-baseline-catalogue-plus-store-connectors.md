# Baseline catalogue plus per-Store Connectors for price data

No Dutch supermarket offers an official product API. We use the open Checkjebon daily dataset (github.com/supermarkt/checkjebon) as the Baseline catalogue for every Store, and add a Connector per Store (AH, Jumbo, Dirk, Lidl) on unofficial app or web APIs, for Offers and live refresh. Vomar has no viable source beyond the Baseline catalogue, so its missing prices are entered by hand and count as stale after 14 days.

## Considered Options

- **Connectors only**: more fragile, and leaves Vomar empty.
- **Paid aggregators (Apify)**: costly, and weak on Offers.
- **Baseline only**: has no Offers, Unit prices or EANs.

## Consequences

- Connectors may break whenever a Store changes its API. When one fails, the system falls back to the last known price, labels it with its date, and shows a warning.
- A daily check that each Connector still works is part of the design.
- Fetching stays polite: no proxies and no getting around bot protection (Plus was dropped from scope for this reason).
- Jumbo is a deliberate exception: its mobile API is gone, so its Connector uses the website's GraphQL API with the site's own client headers. See ADR-0005 for exactly what is sent and what is still refused.
