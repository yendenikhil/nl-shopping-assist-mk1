/**
 * Shopping a confirmed Trip (GLOSSARY: Store list): the shopper ticks Items off each Store list
 * in the shop, then closes the Trip. A tick is stored on the Trip's frozen assignment
 * (`trip_items.ticked_at`), so it survives reloads and becomes the purchase record on closing.
 */
import type { Clock } from '../../clock.ts';
import { transaction, type Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { listItems, markBought, removeItem, UnknownItemError } from '../list/running-list.ts';
import {
  EmptyListError,
  extendTrip,
  getTrip,
  InvalidTripChoiceError,
  openTripChoice,
  openTripId,
  pickedItems,
  TripNotConfirmedError,
  validateList,
  type OpenTripChoice,
  type TripView,
} from './trips.ts';

/** The Item is on none of the Trip's Store lists (not on the Trip, or not matched). */
export class NotOnStoreListError extends Error {}

/** Ticks the Item off (or unticks it) on the Trip's Store list. Only while the Trip is confirmed. */
export function setTicked(db: Database, clock: Clock, tripId: number, itemId: number, ticked: boolean): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(`Trip ${tripId} is ${trip.status}, not being shopped`);
  const onStoreList = trip.storeLists.some((list) => list.items.some((item) => item.itemId === itemId));
  if (!onStoreList) throw new NotOnStoreListError(`Item ${itemId} is on no Store list of Trip ${tripId}`);

  db.prepare('UPDATE trip_items SET ticked_at = ? WHERE trip_id = ? AND item_id = ?').run(
    ticked ? clock.now().toISOString() : null,
    tripId,
    itemId,
  );
  return getTrip(db, tripId, clock.now());
}

/**
 * Closes a confirmed Trip after shopping. Every Item of the Trip leaves the List: a ticked Item
 * was bought (`markBought`: only a quantity raised on the List since the Trip stays), an unticked
 * or not matched one is simply dropped, not a purchase and not coming back (owner decision #34,
 * reversing spec story 41). Items on the List that are not part of the Trip stay. The closed Trip
 * with its ticks is kept as the purchase record (`purchases.ts`).
 */
export function closeTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(`Trip ${tripId} is ${trip.status}, not being shopped`);

  transaction(db, () => {
    const rows = db
      .prepare('SELECT item_id, quantity, ticked_at FROM trip_items WHERE trip_id = ? ORDER BY id')
      .all(tripId) as Array<{ item_id: number; quantity: number; ticked_at: string | null }>;
    for (const row of rows) {
      if (row.ticked_at !== null) markBought(db, clock, row.item_id, row.quantity);
      else dropFromList(db, clock, row.item_id);
    }
    db.prepare("UPDATE trips SET status = 'closed', closed_at = ? WHERE id = ?").run(clock.now().toISOString(), tripId);
  });
  return getTrip(db, tripId, clock.now());
}

/** The Item was ticked: it is bought, so it stays on the Trip (untick it first). */
export class TickedItemError extends Error {}

/**
 * Removes an Item from the Trip page (#42): it leaves the open Trip (draft or confirmed) and the
 * List, as if it had been taken off the List. A ticked Item is bought and stays; untick it first.
 */
export function removeFromTrip(db: Database, clock: Clock, tripId: number, itemId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status === 'closed') throw new TripNotConfirmedError(`Trip ${tripId} is closed`);
  const row = db.prepare('SELECT ticked_at FROM trip_items WHERE trip_id = ? AND item_id = ?').get(tripId, itemId) as
    | { ticked_at: string | null }
    | undefined;
  if (!row) throw new NotOnStoreListError(`Item ${itemId} is not on Trip ${tripId}`);
  if (row.ticked_at !== null) throw new TickedItemError(`Item ${itemId} is ticked; untick it to remove it`);
  transaction(db, () => {
    db.prepare('DELETE FROM trip_items WHERE trip_id = ? AND item_id = ?').run(tripId, itemId);
    dropFromList(db, clock, itemId);
  });
  return getTrip(db, tripId, clock.now());
}

/** Takes the Item off the List if it is still on it. */
function dropFromList(db: Database, clock: Clock, itemId: number): void {
  try {
    removeItem(db, clock, itemId);
  } catch (error) {
    if (!(error instanceof UnknownItemError)) throw error;
  }
}

/** How the shopper deals with a confirmed Trip that is still open when validating the List (#34). */
export type OpenChoice = 'extend' | 'replace';

/**
 * Validation, with one live Trip at a time. With no Trip open it validates the List into a draft.
 * With one open, nothing happens until the shopper chooses: no choice gives the question
 * (`OpenTripChoice`), `extend` adds to the open Trip, `replace` closes it and validates what is left.
 */
export async function validate(deps: AppDeps, open?: unknown): Promise<TripView | OpenTripChoice> {
  if (open !== undefined && open !== 'extend' && open !== 'replace') {
    throw new InvalidTripChoiceError("open must be 'extend' or 'replace'");
  }
  const openId = openTripId(deps.db);
  if (openId === undefined) return validateList(deps);
  if (open === undefined) return openTripChoice(deps.db, openId, deps.clock.now());
  if (open === 'extend') return extendTrip(deps, openId);
  pickedItems(deps.db); // replacing needs Picked Items: say so before the open Trip is closed
  closeTrip(deps.db, deps.clock, openId);
  return validateList(deps);
}

/**
 * Takes a confirmed Trip back to draft (#56): the frozen Store assignments are released and the
 * Trip is planned again from current prices, like any draft. What the shopper decided on the Trip
 * (accepted and rejected Suggestions, rejected options, excluded Stores) is kept. Only while
 * nothing is ticked: ticks are bought Items, so the shopper unticks first.
 */
export function backToDraft(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(`Trip ${tripId} is ${trip.status}, not confirmed`);
  const ticked = db
    .prepare('SELECT COUNT(*) AS n FROM trip_items WHERE trip_id = ? AND ticked_at IS NOT NULL')
    .get(tripId) as { n: number };
  if (ticked.n > 0) throw new TickedItemError('Untick every Item before going back to draft');

  transaction(db, () => {
    db.prepare(
      `UPDATE trip_items SET listing_id = NULL, store = NULL, product = NULL, reason = NULL, price_cents = NULL,
         effective_price_cents = NULL, offer = NULL, price_from = NULL WHERE trip_id = ?`,
    ).run(tripId);
    db.prepare("UPDATE trips SET status = 'draft', confirmed_at = NULL WHERE id = ?").run(tripId);
  });
  return getTrip(db, tripId, clock.now());
}
