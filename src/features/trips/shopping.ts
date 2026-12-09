/**
 * Shopping a confirmed Trip (GLOSSARY: Store list): the shopper ticks Items off each Store list
 * in the shop, then closes the Trip. A tick is stored on the Trip's frozen assignment
 * (`trip_items.ticked_at`), so it survives reloads and becomes the purchase record on closing.
 */
import type { Clock } from '../../clock.ts';
import { transaction, type Database } from '../../db/database.ts';
import { markBought } from '../list/running-list.ts';
import { getTrip, type TripView } from './trips.ts';

/** The Trip is not in the state the request needs (e.g. ticking a draft or a closed Trip). */
export class TripNotConfirmedError extends Error {}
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
 * Closes a confirmed Trip after shopping. Each ticked Item was bought, so it leaves the List
 * (`markBought`). Every unticked Item, including the not matched ones, simply stays on the List,
 * where it has been all along, so nothing still needed is forgotten. The closed Trip with its
 * ticks is kept as the purchase record (`purchases.ts`).
 */
export function closeTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(`Trip ${tripId} is ${trip.status}, not being shopped`);

  transaction(db, () => {
    for (const list of trip.storeLists) {
      for (const item of list.items) if (item.ticked) markBought(db, clock, item.itemId, item.quantity);
    }
    db.prepare("UPDATE trips SET status = 'closed', closed_at = ? WHERE id = ?").run(clock.now().toISOString(), tripId);
  });
  return getTrip(db, tripId, clock.now());
}
