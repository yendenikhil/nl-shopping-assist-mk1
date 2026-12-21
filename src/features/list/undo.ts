/**
 * Undo (ADR-0016): puts back what an Activity entry changed, if nothing has changed it since, and
 * writes that as an entry of its own, so it can be undone too.
 */
import type { AppDeps } from '../../deps.ts';
import { transaction } from '../../db/database.ts';
import { currentHousehold, currentMember } from '../households/households.ts';
import { findEntry, markUndone, recordActivity, subjectsOfEntry } from '../activity/activity.ts';
import { ConflictError } from '../activity/conflict.ts';
import { type DecisionChange, isDecisionChange, reverseDecision, undoDecision } from '../activity/decision-changes.ts';
import { syncQuantityToOpenTrip } from '../trips/trips.ts';
import { backupTripItem, type Change, canBeUndoneAgain, type TripItemBackup, reverse, undoChange } from './list-changes.ts';

export class UnknownEntryError extends Error {}
export class NotUndoableError extends Error {}

/** Undoes the entry; returns the id of the entry the undo is. */
export async function undoEntry(deps: AppDeps, id: number): Promise<number> {
  const { db, clock } = deps;
  const household = currentHousehold();
  const done = transaction(db, () => {
    const entry = findEntry(db, household, currentMember(), id);
    if (!entry) throw new UnknownEntryError(`No entry ${id} in the Activity`);
    if (!entry.undoable) throw new NotUndoableError('That cannot be undone');
    if (entry.undone) throw new ConflictError('Already undone');
    if (entry.changedSince) throw new ConflictError('changed since by ' + entry.changedSince.by);
    const changes = entry.changes as Array<Change | DecisionChange>;
    // An Item taken off the Trip by this undo is backed up first, so that undoing the undo puts it back.
    const backups = new Map<number, TripItemBackup | undefined>();
    for (const [index, change] of changes.entries()) {
      if (change.type === 'on-trip' && !change.before) backups.set(index, backupTripItem(db, change.tripId, change.itemId));
    }
    // Latest first, so changes that depend on each other come back in the order they were made backwards.
    for (const change of [...changes].reverse()) (isDecisionChange(change) ? undoDecision : undoChange)(db, clock, household, change as never);
    const back = changes.map((c, index) => {
      if (isDecisionChange(c)) return reverseDecision(c);
      const turned = reverse(c);
      const restore = backups.get(index);
      return turned.type === 'on-trip' && restore ? { ...turned, restore } : turned;
    });
    // An Item that could not be backed up cannot be put back on the Trip, so that undo cannot be undone.
    const undoable = canBeUndoneAgain(back);
    const undoId = recordActivity(db, clock, {
      kind: 'undo',
      what: `undid "${entry.text}"`,
      changes: back,
      subjects: subjectsOfEntry(db, id),
      undoable,
    });
    markUndone(db, id, undoId);
    return { undoId, quantities: changes.flatMap((c) => (c.type === 'item' && c.before.quantity !== c.after.quantity ? [c.itemId] : [])) };
  });
  // The List's quantity is the Trip's quantity (the open Trip plans the Item again).
  for (const itemId of done.quantities) await syncQuantityToOpenTrip(deps, itemId);
  return done.undoId;
}
