# One Installation serves several Households, which share the Stores' data and nothing else

The app is being made ready for others to run (#84). Until now an Installation served one household, which shared one List (ADR-0003), and its Match decisions were the Installation's. Friends or family would each have needed an Installation of their own: a second Catalogue, and the same requests to the Stores again, possibly from the same home address. On 2026-12-20 the owner decided (#89) that **one Installation serves one or more Households: what comes from the Stores is shared, and what a Household decides or buys stays its own**.

## What is shared and what is private

| Shared by the Installation | Private to each Household |
| --- | --- |
| Listings, prices, Price history, Usual price | The List, Picked marks, what was added before |
| Offers and Offer folders | Trips, purchases, Store lists |
| Automatic Matches, made from Store data alone | Matches it confirmed, rejected, linked or separated |
| When each Listing was last fetched, Blocks, broken Connectors | Rejected suggestions, settings, Home branch, notifications |

- **Matches.** Every Household starts from the automatic Matches. Its own decisions override them for itself only, so two Households may compare the same Listings differently. Neither is told what another decided, not even as a hint: that would show what it buys. Both may answer the same question.
- **Stores.** The Owner decides which Stores the Installation may ask (ADR-0009); each Household chooses among those. A Store is asked when the Owner allows it and at least one Household uses it.
- **Fetching.** The daily Offer fetch covers the Lists of all Households together. The limits of ADR-0010 (15 minutes, 2,000 requests per Store per day, one pace) count for the Installation, not per Household: a price one Household just fetched serves the others.
- **Home branch.** If a Connector ever prices by branch, that price belongs to the branch and is shared; only the choice of branch is private.
- **People.** Each person belongs to exactly one Household. Someone who moves out loses access; the Household's data stays and nothing is copied. A Household that leaves is deleted, after a clear confirmation; the shared data stays. Old backups keep it until they are removed. There is no export.
- **No limit** on the number of Households. The guide says an Installation is for a few who know each other: whoever runs the machine can read every Household's data, in the database and its backups.
- **One Household** sees nothing of Households in the app.

## Considered options

- **One Household per Installation, nothing shared**: no change to the database, but a second Catalogue and a second set of requests for every Household.
- **Several Households sharing one set of Matches**: fewer questions to answer, but one Household could overrule another's comparisons, and someone leaving raises whose decisions stay.
- **Confirmed Matches published between Installations** as a file on GitHub: saves confirming, but a Household's decisions are private here, and the maintainer would check strangers' links for good. Out of scope for #84.

## Consequences

- Every private table and query gets a Household. A Match is no longer one fact about a Listing: Matching becomes the shared automatic links with each Household's decisions on top, stored as pairs of Store product ids so that merging Products cannot lose them.
- The existing household's data becomes the first Household's.
- Each Household sets its own ntfy topic; the ntfy server stays the Owner's setting, so no Household can make the server call an address of its choosing (ADR-0013).
- Replaces "the household shares one List" in ADR-0003, and makes ADR-0002's remembered confirmation a Household's.
