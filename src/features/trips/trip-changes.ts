/**
 * What a change to a Trip did, as the Activity keeps it (ADR-0016): the same shape as the List's
 * changes (`list-changes.ts`), so undo applies one entry's changes backwards whatever they are.
 * Ticks, rejected options, accepted Suggestions and left-out Stores can be undone; confirming,
 * going back to draft, closing, Validation and Price checks are recorded and cannot.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';
import { recordActivity } from '../activity/activity.ts';
import { ConflictError } from '../activity/conflict.ts';

export type TripChange =
  /** A tick: when, and by whom. Null for unticked. */
  | { type: 'tick'; tripId: number; itemId: number; name: string; before: { at: string | null; by: number | null }; after: { at: string | null; by: number | null } }
  /** An option rejected for the Item on this Trip. */
  | { type: 'rejected-option'; tripId: number; itemId: number; name: string; listingId: number; before: boolean; after: boolean }
  /** A Suggestion accepted for the Item on this Trip, and the quantity it set. */
  | { type: 'accepted-suggestion'; tripId: number; itemId: number; name: string; suggestionId: string; before: { accepted: boolean; quantity: number }; after: { accepted: boolean; quantity: number } }
  /** A Store left out of this Trip. */
  | { type: 'excluded-store'; tripId: number; store: string; name: string; before: boolean; after: boolean };

export const tripItemSubject = (tripId: number, itemId: number): string => `trip-item:${tripId}:${itemId}`;

/** What a change touched, for the entry's subjects: no later entry may share one with it when it is undone. */
export function tripSubjects(change: TripChange): string[] {
  return change.type === 'excluded-store' ? [`trip-store:${change.tripId}:${change.store}`] : [tripItemSubject(change.tripId, change.itemId)];
}

/** Writes the entry of a Trip change that can be undone. */
export function recordTripChange(db: Database, clock: Clock, kind: string, what: string, changes: TripChange[]): number {
  return recordActivity(db, clock, { kind, what, changes, subjects: [...new Set(changes.flatMap(tripSubjects))] });
}

/** Writes the entry of a change that cannot be undone (Validation, confirming, closing, a Price check). */
export function recordTripEvent(db: Database, clock: Clock, kind: string, what: string, subjects: readonly string[] = []): number {
  return recordActivity(db, clock, { kind, what, changes: [], subjects, undoable: false });
}

/** Whether the change is one of these (the others are the List's). */
export const isTripChange = (change: { type: string }): change is TripChange =>
  ['tick', 'rejected-option', 'accepted-suggestion', 'excluded-store'].includes(change.type);

function statusOf(db: Database, tripId: number): string | undefined {
  return (db.prepare('SELECT status FROM trips WHERE id = ?').get(tripId) as { status: string } | undefined)?.status;
}

/** Puts back what the change was before. Throws a ConflictError when the Trip is no longer in a state where that makes sense. */
export function undoTripChange(db: Database, change: TripChange): void {
  const { before } = change;
  if (change.type === 'tick') {
    if (statusOf(db, change.tripId) !== 'confirmed') throw new ConflictError('The Trip is no longer being shopped');
    db.prepare('UPDATE trip_items SET ticked_at = ?, ticked_by = ? WHERE trip_id = ? AND item_id = ?').run(
      change.before.at,
      change.before.by,
      change.tripId,
      change.itemId,
    );
  } else if (change.type === 'rejected-option') {
    if (statusOf(db, change.tripId) !== 'draft') throw new ConflictError('The Trip is no longer a draft');
    if (before) {
      db.prepare('INSERT OR IGNORE INTO trip_rejected_options (trip_id, item_id, listing_id) VALUES (?, ?, ?)').run(change.tripId, change.itemId, change.listingId);
    } else {
      db.prepare('DELETE FROM trip_rejected_options WHERE trip_id = ? AND item_id = ? AND listing_id = ?').run(change.tripId, change.itemId, change.listingId);
    }
  } else if (change.type === 'accepted-suggestion') {
    if (statusOf(db, change.tripId) !== 'draft') throw new ConflictError('The Trip is no longer a draft');
    const { accepted, quantity } = change.before;
    db.prepare('DELETE FROM trip_accepted_suggestions WHERE trip_id = ? AND item_id = ? AND suggestion_id = ?').run(change.tripId, change.itemId, change.suggestionId);
    if (accepted) db.prepare('INSERT INTO trip_accepted_suggestions (trip_id, item_id, suggestion_id) VALUES (?, ?, ?)').run(change.tripId, change.itemId, change.suggestionId);
    db.prepare('UPDATE trip_items SET quantity = ? WHERE trip_id = ? AND item_id = ?').run(quantity, change.tripId, change.itemId);
  } else {
    if (statusOf(db, change.tripId) !== 'draft') throw new ConflictError('The Trip is no longer a draft');
    if (before) db.prepare('INSERT OR IGNORE INTO trip_excluded_stores (trip_id, store) VALUES (?, ?)').run(change.tripId, change.store);
    else db.prepare('DELETE FROM trip_excluded_stores WHERE trip_id = ? AND store = ?').run(change.tripId, change.store);
  }
}
