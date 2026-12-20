# Each Household keeps an Activity; pages catch up by asking

The app is being made ready for others to run (#84), and a Household now has several Members who sign in (ADR-0011, ADR-0012). Two of them shop from one Trip. One ticks the milk off, and the other's phone must show it, and show who did it. Otherwise nobody knows whether a tick was a mistake. Until now nothing recorded who changed anything, a tick stored only its time, and no page reloaded itself. On 2026-12-21 the owner decided (#109) that **each Household keeps an Activity: one entry for every change a Member makes, written beside the data. Pages catch up by asking whether there is a new entry, and undo works from the Activity.**

## The Activity

- **One entry per change** a Member makes to the Household's data: the Member, the time, the kind of change, what it changed and what it was before. It is written in the same transaction as the change, so the two never disagree. The List, Trips and Matches stay in their own tables.
- **What goes in**: every change from the List, the Trip, Matches and settings, and Price checks ("Nik checked prices"). Every Member of the Household sees all of it. No other Household sees it, and Owners don't either (ADR-0011).
- **The Installation activity**, seen by Owners only, records what Owners do: allowing a Store or no longer allowing it, creating or deleting a Household, adding or removing a Member, making a Member an Owner, making a reset link, and starting a refresh, Offer fetch or health check by hand. Nothing in it can be undone.
- **What the app does by itself** goes in neither: the nightly refresh, Offer fetches, automatic Matches and Blocks.
- **Kept as long as the Household exists**, never trimmed, and still in old backups (ADR-0011). An entry points to its Member, so a removed Member shows as "Anna (removed)" and a renamed Member shows the new name.

## Where it shows

- **On the Trip**: "Nik · 14:02" under each ticked Item, and "Confirmed by Anna, 10:12" or "Closed by Nik, 14:40" in its state line.
- **An Activity page under More**: newest first, grouped by day, in plain sentences.
- **Nowhere else.** The List doesn't show who added or Picked an Item.

## Catching up

- **Every page reloads its data when it comes back into view.**
- **While it is visible**, the Trip page of a Trip being shopped asks every 5 seconds whether there is an entry newer than the last one it saw, and the List page asks every 30 seconds. The Activity is the change counter, so the question costs one small query.
- **On a change**, the page redraws and briefly highlights what another Member changed ("Anna ticked Melk"). A Member's own changes aren't announced to them.
- **There are no locks; the last change wins.** A change that changes nothing records nothing. When the server refuses something because another Member changed things first, the message names them and the time ("Anna closed this Trip at 14:40"), and the page reloads.

## Undo

- **Any Member can undo any entry in their Household's Activity**, as long as nothing has changed that thing since. Otherwise the entry says "changed since by Nik". An undo is an entry itself, so it can be undone.
- **Can be undone**: adding, removing and clearing Items, quantity, Picked, fallback and Product, ticking and unticking, taking an Item off the Trip, rejecting an option and taking that back, taking or rejecting a Suggestion, confirming, rejecting, linking and unlinking a Match, leaving out a Store, and settings.
- **Can't be undone**: a Price check, Validation, closing a Trip, Members joining or being removed, and the Installation activity.
- **Undo appears in two places**: a bar after the Member's own change ("Ticked Melk · Undo"), for 8 seconds or until their next change, and a button on each Activity entry that can still be undone, with no time limit.
- **Ask only before something that can't be undone.** Taking an Item off the Trip stops asking first. Clear all becomes undoable as one step. Closing a Trip keeps its question.

## Considered options

- **Event sourcing**, where the Activity *is* the data and the List is replayed from it: more thorough, but every feature would be rewritten, which is too much for a lightly maintained app.
- **Only "changed by" columns on the rows**: enough to show who ticked an Item, but no Activity page, no undo and no change counter.
- **Pushing changes to other phones** (server-sent events, WebSockets, Web Push): Web Push needs HTTPS and a service worker, which ADR-0012 rules out because plain HTTP at home must work. A connection kept open needs care at every reverse proxy. For two phones, asking every few seconds is simpler.
- **Undo only for one's own last change**: it would miss the other half of the case, finding and reversing a Member's mistake afterwards.
- **A join notification through ntfy**: ntfy carries Offer alerts, and nothing else goes there.

## Consequences

- Every route that changes Household data writes an Activity entry with the signed-in Member, and the "before" for anything that can be undone.
- Removing an Item already only marks it removed (`removed_at`), so removing an Item and Clear all can be undone by clearing that mark.
