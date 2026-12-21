/**
 * What a change to the List did, as the Activity keeps it (ADR-0016): the state of each Item it
 * touched before and after, and the Suggestions it rejected. Undo applies a change backwards; the
 * undo's own entry holds the same changes turned round, so it can be undone too.
 */
import type { Clock } from '../../clock.ts';
import { type Database, transaction } from '../../db/database.ts';
import { currentHousehold } from '../households/households.ts';
import { recordActivity } from '../activity/activity.ts';
import { findListingById } from '../catalogue/listings.ts';
import { dropFromOpenTrip, leaveTrip } from '../trips/trips.ts';
import { isTripChange, tripItemSubject, tripSubjects, type TripChange, undoTripChange } from '../trips/trip-changes.ts';
import { chosenListing, findItemOnList } from './running-list.ts';
import { rejectedSuggestions } from './rejected-suggestions.ts';
import { ConflictError } from '../activity/conflict.ts';

/** Everything about an Item that a List change can alter. */
export interface ItemState {
  removed: boolean;
  quantity: number;
  picked: boolean;
  listingId: number;
  kind: string;
  fallbackListingId: number | null;
}

export type Change =
  | { type: 'item'; itemId: number; name: string; before: ItemState; after: ItemState }
  /** The suggestions rejected for the Item (all its rows of the same chosen Listing). */
  | { type: 'rejections'; itemId: number; name: string; before: string[]; after: string[] }
  /** The Item is on (`after`) or off (before) the Trip; undoing a taken Suggestion takes it off, and cannot put it back. */
  | { type: 'on-trip'; itemId: number; name: string; tripId: number; before: boolean; after: boolean; restore?: TripItemBackup }
  | TripChange;

/**
 * An Item taken off the Trip, as it was there (the Trip's row of it and what was decided for it),
 * so undo can put it back. Without it, the Item cannot be put back.
 */
export interface TripItemBackup {
  status: string;
  row: Record<string, unknown>;
  accepted: string[];
  rejected: number[];
}

/** What a Trip's row of an Item holds now, to put back later. */
export function backupTripItem(db: Database, tripId: number, itemId: number): TripItemBackup | undefined {
  const row = db.prepare('SELECT * FROM trip_items WHERE trip_id = ? AND item_id = ?').get(tripId, itemId);
  if (!row) return undefined;
  const { status } = db.prepare('SELECT status FROM trips WHERE id = ?').get(tripId) as { status: string };
  return {
    status,
    row: { ...row },
    accepted: db.prepare('SELECT suggestion_id FROM trip_accepted_suggestions WHERE trip_id = ? AND item_id = ?').all(tripId, itemId).map((r) => String(r.suggestion_id)),
    rejected: db.prepare('SELECT listing_id FROM trip_rejected_options WHERE trip_id = ? AND item_id = ?').all(tripId, itemId).map((r) => Number(r.listing_id)),
  };
}

/** Whether undoing the changes' entry can itself be undone: putting an Item on the Trip again cannot be put back unless it was backed up. */
export const canBeUndoneAgain = (back: readonly { type: string }[]): boolean => !(back as readonly Change[]).some((c) => c.type === 'on-trip' && c.before && !c.restore);

export const itemSubject = (itemId: number): string => `item:${itemId}`;

/** The Items of the Household that are on its List, plus these (even if they have left it), by id. */
export function snapshotItems(db: Database, household: number, alsoIds: Iterable<number> = []): Map<number, ItemState & { name: string }> {
  const ids = [...alsoIds];
  const rows = db
    .prepare(
      `SELECT id, kind, listing_id, fallback_listing_id, quantity, picked, removed_at FROM items
       WHERE household_id = ? AND (removed_at IS NULL${ids.length ? ` OR id IN (${ids.map(() => '?').join(', ')})` : ''})`,
    )
    .all(household, ...ids);
  return new Map(
    rows.map((row) => [
      Number(row.id),
      {
        removed: row.removed_at !== null,
        quantity: Number(row.quantity),
        picked: row.picked === 1,
        listingId: Number(row.listing_id),
        kind: String(row.kind),
        fallbackListingId: row.fallback_listing_id === null ? null : Number(row.fallback_listing_id),
        name: findListingById(db, Number(row.listing_id))?.name ?? 'an Item',
      },
    ]),
  );
}

type Snapshot = ReturnType<typeof snapshotItems>;

const sameState = (a: ItemState, b: ItemState): boolean =>
  a.removed === b.removed && a.quantity === b.quantity && a.picked === b.picked && a.listingId === b.listingId && a.kind === b.kind && a.fallbackListingId === b.fallbackListingId;

/** The Items that differ between the two snapshots; an Item new in `after` was removed before. */
export function itemChanges(before: Snapshot, after: Snapshot): Change[] {
  const changes: Change[] = [];
  for (const [itemId, now] of after) {
    const { name: _name, ...afterState } = now;
    const was = before.get(itemId);
    const beforeState: ItemState = was ? (({ name: _n, ...rest }) => rest)(was) : { ...afterState, removed: true };
    if (!sameState(beforeState, afterState)) changes.push({ type: 'item', itemId, name: now.name, before: beforeState, after: afterState });
  }
  return changes;
}

/** How a List change is told in the Activity. */
export type Intent = 'take-off' | 'add' | 'remove' | 'clear' | 'pick-all' | 'swap' | 'take-suggestion' | 'edit';

/** The kind and wording (after the Member's name) of a change. */
export function describe(intent: Intent, changes: readonly Change[], listingName: (id: number | null) => string): { kind: string; what: string } {
  const items = changes.filter((c) => c.type === 'item');
  const first = items[0] ?? changes[0]!;
  const name = 'name' in first ? first.name : 'an Item';
  if (intent === 'take-off') return { kind: 'item_taken_off_trip', what: `took ${name} off the Trip` };
  if (intent === 'add') return { kind: 'item_added', what: `added ${name}` };
  if (intent === 'remove') return { kind: 'item_removed', what: `removed ${name}` };
  if (intent === 'clear') return { kind: 'list_cleared', what: `cleared the List (${items.length} ${items.length === 1 ? 'Item' : 'Items'})` };
  if (intent === 'pick-all') {
    const picked = items.some((c) => c.type === 'item' && c.after.picked);
    return { kind: 'picked_all', what: picked ? 'picked all Items' : 'unpicked all Items' };
  }
  if (intent === 'swap') {
    const swap = items.find((c) => c.type === 'item' && c.after.listingId !== c.before.listingId);
    return swap?.type === 'item'
      ? { kind: 'product_swapped', what: `changed ${listingName(swap.before.listingId)} to ${listingName(swap.after.listingId)}` }
      : { kind: 'product_swapped', what: `combined ${name} with another Item` };
  }
  if (intent === 'take-suggestion') return { kind: 'suggestion_taken', what: `took a suggestion for ${name}` };

  // A change of one Item: told by what differs.
  if (first.type === 'rejections') {
    return first.after.length < first.before.length
      ? { kind: 'suggestions_reset', what: `forgot the rejected suggestions of ${name}` }
      : { kind: 'suggestion_rejected', what: `rejected a suggestion for ${name}` };
  }
  if (first.type !== 'item') return { kind: 'item_changed', what: `changed ${name}` };
  const { before, after } = first;
  const told: Array<[string, string]> = [];
  if (before.fallbackListingId !== after.fallbackListingId) {
    told.push(['fallback_changed', after.fallbackListingId === null ? `removed the fallback of ${name}` : `set the fallback of ${name} to ${listingName(after.fallbackListingId)}`]);
  }
  if (before.quantity !== after.quantity) told.push(['quantity_changed', `changed ${name} from ${before.quantity} to ${after.quantity}`]);
  if (before.picked !== after.picked) told.push(['picked_changed', `${after.picked ? 'picked' : 'unpicked'} ${name}`]);
  if (told.length === 1) return { kind: told[0]![0], what: told[0]![1] };
  return { kind: 'item_changed', what: `changed ${name}` };
}

/** Everything other than the Item states that a change touches, for the entry's subjects. */
export const subjectsOf = (changes: readonly Change[]): string[] => [
  ...new Set(
    changes.flatMap((c) => {
      if (isTripChange(c)) return tripSubjects(c);
      return c.type === 'on-trip' ? [itemSubject(c.itemId), tripItemSubject(c.tripId, c.itemId)] : [itemSubject(c.itemId)];
    }),
  ),
];

/**
 * Runs a List change in one transaction and writes its Activity entry in it: the Items of the
 * Household before and after are compared, so a change that changes nothing records nothing.
 * Returns what `work` returned and the entry's id (undefined when nothing changed).
 */
export function recordingListChange<T>(
  db: Database,
  clock: Clock,
  intent: Intent,
  work: () => T,
  extra: () => Change[] = () => [],
): { result: T; entry: number | undefined } {
  const household = currentHousehold();
  return transaction(db, () => {
    const before = snapshotItems(db, household);
    const result = work();
    const after = snapshotItems(db, household, before.keys());
    const changes = [...itemChanges(before, after), ...extra()];
    if (changes.length === 0) return { result, entry: undefined };
    const listingName = (id: number | null) => (id === null ? 'nothing' : (findListingById(db, id)?.name ?? 'an Item'));
    const { kind, what } = describe(intent, changes, listingName);
    return { result, entry: recordActivity(db, clock, { kind, what, changes, subjects: subjectsOf(changes) }) };
  });
}

/** Writes the entry for changes already made (the caller is inside its own transaction). */
export function recordListChanges(db: Database, clock: Clock, intent: Intent, changes: Change[]): number | undefined {
  if (changes.length === 0) return undefined;
  const listingName = (id: number | null) => (id === null ? 'nothing' : (findListingById(db, id)?.name ?? 'an Item'));
  const { kind, what } = describe(intent, changes, listingName);
  return recordActivity(db, clock, { kind, what, changes, subjects: subjectsOf(changes), undoable: true });
}

/** The change turned round: what it was after becomes what it was before. */
export function reverse(change: Change): Change {
  return { ...change, before: change.after, after: change.before } as Change;
}

/** Puts the Item (or the rejections) back as `change.before` says. Throws a ConflictError when that can't be done. */
export function undoChange(db: Database, clock: Clock, household: number, change: Change): void {
  if (change.type === 'item') {
    const now = db.prepare('SELECT removed_at FROM items WHERE id = ? AND household_id = ?').get(change.itemId, household);
    if (!now) return;
    const { before } = change;
    if (!before.removed && now.removed_at !== null) {
      const twin = db.prepare('SELECT 1 FROM items WHERE household_id = ? AND removed_at IS NULL AND listing_id = ? AND id != ?').get(household, before.listingId, change.itemId);
      if (twin) throw new ConflictError(`${change.name} is on the List again`);
    }
    db.prepare('UPDATE items SET removed_at = CASE WHEN ? = 1 THEN COALESCE(removed_at, ?) ELSE NULL END, quantity = ?, picked = ?, listing_id = ?, kind = ?, fallback_listing_id = ? WHERE id = ?').run(
      before.removed ? 1 : 0,
      clock.now().toISOString(),
      before.quantity,
      before.picked ? 1 : 0,
      before.listingId,
      before.kind,
      before.fallbackListingId,
      change.itemId,
    );
    if (before.removed) dropFromOpenTrip(db, household, change.itemId);
  } else if (change.type === 'rejections') {
    const rows = 'SELECT id FROM items WHERE listing_id = (SELECT listing_id FROM items WHERE id = ?) AND household_id = ?';
    db.prepare(`DELETE FROM item_rejected_suggestions WHERE item_id IN (${rows})`).run(change.itemId, household);
    for (const suggestionId of change.before) {
      db.prepare("INSERT OR IGNORE INTO item_rejected_suggestions (household_id, item_id, suggestion_id, rejected_at) VALUES (?, ?, ?, ?)").run(household, change.itemId, suggestionId, clock.now().toISOString());
    }
  } else if (change.type === 'on-trip') {
    if (!change.before) return leaveTrip(db, change.tripId, change.itemId);
    putBackOnTrip(db, change);
  } else {
    undoTripChange(db, change);
  }
}

/** Puts an Item back on the Trip it was taken off, as it was there. Only while the Trip is as it was. */
function putBackOnTrip(db: Database, change: Extract<Change, { type: 'on-trip' }>): void {
  const { restore } = change;
  if (!restore) throw new ConflictError('An Item cannot be put back on the Trip'); // not offered: the entry is not undoable
  const trip = db.prepare('SELECT status FROM trips WHERE id = ?').get(change.tripId) as { status: string } | undefined;
  if (trip?.status !== restore.status) throw new ConflictError('The Trip has changed');
  if (db.prepare('SELECT 1 FROM trip_items WHERE trip_id = ? AND item_id = ?').get(change.tripId, change.itemId)) {
    throw new ConflictError(`${change.name} is on the Trip again`);
  }
  const columns = Object.keys(restore.row).filter((column) => column !== 'id');
  db.prepare(`INSERT INTO trip_items (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => restore.row[c] as never));
  for (const id of restore.accepted) db.prepare('INSERT OR IGNORE INTO trip_accepted_suggestions (trip_id, item_id, suggestion_id) VALUES (?, ?, ?)').run(change.tripId, change.itemId, id);
  for (const listingId of restore.rejected) db.prepare('INSERT OR IGNORE INTO trip_rejected_options (trip_id, item_id, listing_id) VALUES (?, ?, ?)').run(change.tripId, change.itemId, listingId);
}

/**
 * Runs a change of the suggestions rejected for an Item and writes its entry (a change of the
 * Item's rejections is what differs afterwards; nothing differing records nothing).
 */
export function recordingRejections<T>(db: Database, clock: Clock, itemId: number, work: () => T): { result: T; entry: number | undefined } {
  const rejections = () => [...rejectedSuggestions(db, itemId)].sort();
  let before: string[] = [];
  return recordingListChange(
    db,
    clock,
    'edit',
    () => {
      before = rejections();
      return work();
    },
    () => {
      const after = rejections();
      const name = chosenListing(findItemOnList(db, itemId)).name;
      return after.join() === before.join() ? [] : [{ type: 'rejections', itemId, name, before, after }];
    },
  );
}
