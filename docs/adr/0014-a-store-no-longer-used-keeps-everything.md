# A Store that stops being used keeps everything, and comes back where it was

The app is being made ready for others to run (#84). A Store stops being used in three ways: the Owner no longer allows it, a Household no longer chooses it, or a lasting block turns it off (ADR-0010). When Lidl left the app, its data was deleted and its Items moved to other Stores. That suited a Store leaving for good. These Stores may come back. On 2026-12-20 the owner decided (#99) that **a Store that stops being used keeps all its data, disappears from everything but Settings, and comes back exactly where it was**.

## Allowed and chosen

- **The Owner allows** the Stores the Installation may ask. **Each Household chooses** among them. Settings shows two lists: the allowed Stores (Owners only) and "Stores we use" (any Member of the Household). On the first start, one tick does both.
- **A lasting block takes away the allowed state.** Settings and the List say why.
- A Store is asked only when it is allowed and at least one Household chooses it (ADR-0011). An allowed Store that no Household chooses is not filled.
- **A Household keeps at least one chosen Store.** If the Owner or a block takes away its last one, the List says there is no Store to compare at and points to Settings. The List stays usable.

## When a Store stops being used

- **Nothing is deleted.** This covers the shared Listings, prices, Price history, Offers and automatic Matches. It also covers each Household's Match decisions, Home branch, rejected Suggestions and its Items' links. Asking the Store just stops. The Price history has a gap, and the Usual price stays unknown until recent prices come in again.
- **The Store disappears everywhere except Settings** for a Household that does not choose it, or when it is not allowed. That means search, Candidates, comparisons on the List and the Trip, Trip assignment, Offer alerts and the "prices may be old" banner. A short block, before it lasts, behaves as before: the Store is still compared, with stale prices marked.
- **An Item only that Store sells** stays on the List with its Picked mark, marked "Only at Dirk, which you don't use". This includes its Store brand items. Validation still adds it to the Trip as not matched, with that reason. An Item another Store also sells is simply compared there.
- **Trips.** A draft Trip is worked out again without the Store. A confirmed Trip may already be in the shopper's hand, so it is left as it is, and closed Trips are history.
- **If the Owner stops allowing a Store** that Households use, they keep their choice unused and are told once. If the Owner allows it again, it comes back for them.

## When it comes back

- **No second fill** (ADR-0010). If its last successful refresh is more than 8 days old, the Store is refreshed once on the coming night, then goes back to the Installation's own night. Stopping a Store and starting it again therefore adds at most one refresh a week.
- **After a lasting block**, allowing the Store again sends one health check at once. If it passes, the Store resumes. If it is still refused, the Store stays off and the Owner is told on the spot. It does not start another 14 days of daily checks.
- **A first fill that gets no answer** is tried 3 more times, 20 minutes apart. After that it is tried once a night, in the Installation's refresh window (00:00–05:00), until it gets an answer. The Getting started card shows "no answer" meanwhile. A block during a first fill follows ADR-0010, and the card shows "refused".

## Considered options

- **Delete a Store's data when it stops being used**, as was done for Lidl: a cleaner database, but turning a Store on again would need a second full fill and the Household's Match decisions would be lost.
- **Move or remove the Items it alone sells**: the Household would lose what it chose, for a Store it may choose again next week.
- **Keep comparing a Store turned off for good, with stale prices**: it would keep sending the shopper to a shop on prices nobody checks any more.
- **Wait for the Store's own refresh night when it comes back**: search and Candidates would show prices months old for up to six days.
- **Clear Households' choices when the Owner stops allowing a Store**: each Household would have to find and choose it again.

## Consequences

- Replaces, in ADR-0010, "turning a Store off and on again does not fill it a second time" with the refresh on the coming night above, and "waits for the owner to turn it on again" with the health check sent when the Store is allowed again.
- Every search, comparison and fetch needs the Household's chosen Stores and the allowed Stores, in place of the fixed list of Stores in the code.
