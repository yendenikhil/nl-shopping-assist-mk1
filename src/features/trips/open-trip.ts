/**
 * The open Trip (draft or confirmed; at most one at a time) and the Items on it. Kept apart from
 * `trips.ts` so the List can ask which Items are on the Trip without depending on Trips' planning:
 * this module reads only the Trips' own tables.
 */
import type { Database } from '../../db/database.ts';

/** The Household's open Trip's id, or undefined when none is open. */
export function openTripId(db: Database, household: number): number | undefined {
  const row = db
    .prepare("SELECT id FROM trips WHERE household_id = ? AND status IN ('draft', 'confirmed') ORDER BY id DESC LIMIT 1")
    .get(household) as
    | { id: number }
    | undefined;
  return row?.id;
}

/** The Listings ticked on the open Trip: bought already, though the Trip is not closed yet. */
export function listingIdsTickedOnOpenTrip(db: Database, household: number): number[] {
  const tripId = openTripId(db, household);
  if (tripId === undefined) return [];
  const rows = db
    .prepare('SELECT listing_id FROM trip_items WHERE trip_id = ? AND ticked_at IS NOT NULL AND listing_id IS NOT NULL')
    .all(tripId) as Array<{ listing_id: number }>;
  return rows.map((row) => row.listing_id);
}

/** The ids of the Items on the open Trip, ticked or not; empty when none is open. */
export function itemIdsOnOpenTrip(db: Database, household: number): Set<number> {
  const tripId = openTripId(db, household);
  if (tripId === undefined) return new Set();
  const rows = db.prepare('SELECT item_id FROM trip_items WHERE trip_id = ?').all(tripId) as Array<{ item_id: number }>;
  return new Set(rows.map((row) => row.item_id));
}
