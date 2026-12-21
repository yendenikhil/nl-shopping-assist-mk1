/**
 * Shopping a confirmed Trip (GLOSSARY: Store list): the shopper ticks Items off each Store list
 * in the shop, then closes the Trip. A tick is stored on the Trip's frozen assignment
 * (`trip_items.ticked_at`), so it survives reloads and becomes the purchase record on closing.
 */
import type { Clock } from '../../clock.ts';
import { transaction, type Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { currentMember } from '../households/households.ts';
import { backupTripItem, recordingListChange } from '../list/list-changes.ts';
import { markBought, pickAgain, unpick } from '../list/running-list.ts';
import { recordTripChange, recordTripEvent } from './trip-changes.ts';
import {
  EmptyListError,
  getTrip,
  leaveTrip,
  TripNotConfirmedError,
  tripSubjectsOf,
  validateList,
  type TripView,
} from './trips.ts';
import { refusalNamingMember } from './refusal.ts';

/** The Item is on none of the Trip's Store lists (not on the Trip, or not matched). */
export class NotOnStoreListError extends Error {}

/** Ticks the Item off (or unticks it) on the Trip's Store list. Only while the Trip is confirmed. */
export function setTicked(db: Database, clock: Clock, tripId: number, itemId: number, ticked: boolean): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(refusalNamingMember(db, tripId, `Trip ${tripId} is ${trip.status}, not being shopped`));
  const onStoreList = trip.storeLists.some((list) => list.items.some((item) => item.itemId === itemId));
  if (!onStoreList) throw new NotOnStoreListError(`Item ${itemId} is on no Store list of Trip ${tripId}`);

  transaction(db, () => {
    const before = db.prepare('SELECT ticked_at, ticked_by FROM trip_items WHERE trip_id = ? AND item_id = ?').get(tripId, itemId) as { ticked_at: string | null; ticked_by: number | null };
    if ((before.ticked_at !== null) === ticked) return; // ticked already (or unticked already): nothing changed
    const after = { at: ticked ? clock.now().toISOString() : null, by: ticked ? currentMember() : null };
    db.prepare('UPDATE trip_items SET ticked_at = ?, ticked_by = ? WHERE trip_id = ? AND item_id = ?').run(after.at, after.by, tripId, itemId);
    const name = trip.storeLists.flatMap((list) => list.items).find((item) => item.itemId === itemId)!.name;
    recordTripChange(db, clock, ticked ? 'ticked' : 'unticked', `${ticked ? 'ticked' : 'unticked'} ${name}`, [
      { type: 'tick', tripId, itemId, name, before: { at: before.ticked_at, by: before.ticked_by }, after },
    ]);
  });
  return getTrip(db, tripId, clock.now());
}

/**
 * Closes a confirmed Trip after shopping. Every Item stays on the List (#53, reversing owner
 * decision #34): a ticked Item was bought and stays unpicked (`markBought`: a quantity raised on
 * the List since the Trip is kept), an unticked or not matched one is Picked again, so it comes
 * back on the next Trip. The closed Trip with its ticks is kept as the purchase record (`purchases.ts`).
 */
export function closeTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(refusalNamingMember(db, tripId, `Trip ${tripId} is ${trip.status}, not being shopped`));

  transaction(db, () => {
    const rows = db
      .prepare('SELECT item_id, quantity, ticked_at FROM trip_items WHERE trip_id = ? ORDER BY id')
      .all(tripId) as Array<{ item_id: number; quantity: number; ticked_at: string | null }>;
    for (const row of rows) {
      if (row.ticked_at !== null) markBought(db, row.item_id, row.quantity);
      else pickAgain(db, row.item_id);
    }
    db.prepare("UPDATE trips SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?").run(clock.now().toISOString(), currentMember(), tripId);
    recordTripEvent(db, clock, 'trip_closed', 'closed the Trip', tripSubjectsOf(db, tripId));
  });
  return getTrip(db, tripId, clock.now());
}

/** The Item was ticked: it is bought, so it stays on the Trip (untick it first). */
export class TickedItemError extends Error {}

/**
 * Removes an Item from the Trip page (#42, #53): it leaves the open Trip (draft or confirmed) but
 * stays on the List, unpicked (the shopper does not want it this Trip). A ticked Item is bought and stays; untick it first.
 */
export function removeFromTrip(db: Database, clock: Clock, tripId: number, itemId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status === 'closed') throw new TripNotConfirmedError(refusalNamingMember(db, tripId, `Trip ${tripId} is closed`));
  const row = db.prepare('SELECT ticked_at FROM trip_items WHERE trip_id = ? AND item_id = ?').get(tripId, itemId) as
    | { ticked_at: string | null }
    | undefined;
  if (!row) throw new NotOnStoreListError(`Item ${itemId} is not on Trip ${tripId}`);
  if (row.ticked_at !== null) throw new TickedItemError(`Item ${itemId} is ticked; untick it to remove it`);
  const backup = backupTripItem(db, tripId, itemId);
  const name = trip.items.find((i) => i.itemId === itemId)?.name ?? trip.notMatched.find((i) => i.itemId === itemId)?.name ?? 'an Item';
  recordingListChange(
    db,
    clock,
    'take-off',
    () => {
      leaveTrip(db, tripId, itemId);
      unpick(db, itemId);
    },
    () => [{ type: 'on-trip', itemId, name, tripId, before: true, after: false, restore: backup }],
  );
  return getTrip(db, tripId, clock.now());
}

/**
 * Takes a confirmed Trip back to draft (#56): the frozen Store assignments are released and the
 * Trip is planned again from current prices, like any draft. What the shopper decided on the Trip
 * (accepted and rejected Suggestions, rejected options, excluded Stores) is kept. Only while
 * nothing is ticked: ticks are bought Items, so the shopper unticks first.
 */
export function backToDraft(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(refusalNamingMember(db, tripId, `Trip ${tripId} is ${trip.status}, not confirmed`));
  const ticked = db
    .prepare('SELECT COUNT(*) AS n FROM trip_items WHERE trip_id = ? AND ticked_at IS NOT NULL')
    .get(tripId) as { n: number };
  if (ticked.n > 0) throw new TickedItemError('Untick every Item before going back to draft');

  transaction(db, () => {
    db.prepare(
      `UPDATE trip_items SET listing_id = NULL, store = NULL, product = NULL, reason = NULL, price_cents = NULL,
         effective_price_cents = NULL, offer = NULL, price_from = NULL WHERE trip_id = ?`,
    ).run(tripId);
    db.prepare("UPDATE trips SET status = 'draft', confirmed_at = NULL, confirmed_by = NULL WHERE id = ?").run(tripId);
    recordTripEvent(db, clock, 'trip_back_to_draft', 'took the Trip back to draft', tripSubjectsOf(db, tripId));
  });
  return getTrip(db, tripId, clock.now());
}
