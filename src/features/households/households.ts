/**
 * Households (GLOSSARY: Household, ADR-0011). One Installation serves one or more; the List, its
 * rejected suggestions, Trips, purchases, settings and Offer alerts belong to one. The current Household is
 * the signed-in Member's (ADR-0012): the sign-in check (members/auth.ts) states it for the length of the
 * request, and this is the one place that reads it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Clock } from '../../clock.ts';
import { type Database, transaction } from '../../db/database.ts';
import { recordInstallation } from '../activity/installation-activity.ts';

const requestHousehold = new AsyncLocalStorage<{ household: number; member: number | undefined; undoable?: number }>();

/** Runs `work` for a request of a Member of this Household (`member`: who, for the Activity). */
export function forHousehold<T>(household: number, work: () => T, member?: number): T {
  return requestHousehold.run({ household, member }, work);
}

/** The signed-in Member of the request being served: the one an Activity entry names. */
export function currentMember(): number {
  const member = requestHousehold.getStore()?.member;
  if (member === undefined) throw new Error('No Member: nobody is signed in');
  return member;
}

/** The signed-in Member of the request being served, or undefined outside one (the commands). */
export function requestedMember(): number | undefined {
  return requestHousehold.getStore()?.member;
}

/** Notes the entry of this request's latest change that can be undone, for the page's undo bar. */
export function noteUndoableEntry(id: number): void {
  const store = requestHousehold.getStore();
  if (store) store.undoable = id;
}

/** The latest entry of this request that can be undone, or undefined. */
export function undoableEntryOfRequest(): number | undefined {
  return requestHousehold.getStore()?.undoable;
}

/** The Household of the request being served, or undefined outside one (the scheduler and the commands). */
export function requestedHousehold(): number | undefined {
  return requestHousehold.getStore()?.household;
}

/** The signed-in Member's Household. Only a request that passed the sign-in check has one. */
export function currentHousehold(): number {
  const household = requestHousehold.getStore()?.household;
  if (household === undefined) throw new Error('No Household: nobody is signed in');
  return household;
}

/**
 * Every Household of the Installation. For what is still decided for the Installation as a whole
 * (Matching's review queue), which for now looks at every Household's List and purchases.
 */
export function householdIds(db: Database): number[] {
  return db.prepare('SELECT id FROM households ORDER BY id').all().map((row) => Number(row.id));
}

export interface HouseholdRow {
  id: number;
  name: string;
}

/** Every Household with its name, first made first. */
export function listHouseholds(db: Database): HouseholdRow[] {
  return db.prepare('SELECT id, name FROM households ORDER BY id').all().map((row) => ({ id: Number(row.id), name: String(row.name) }));
}

/** Makes a Household and returns its id. */
export function createHousehold(db: Database, name: string): number {
  return Number(db.prepare('INSERT INTO households (name) VALUES (?)').run(name).lastInsertRowid);
}

export function renameHousehold(db: Database, id: number, name: string): void {
  db.prepare('UPDATE households SET name = ? WHERE id = ?').run(name, id);
}

export interface HouseholdMemberRow {
  id: number;
  name: string;
  owner: boolean;
}

/** Every Household with its Members' names, for an Owner: never what is in the Household (ADR-0012). */
export function householdsWithMembers(db: Database): Array<HouseholdRow & { members: HouseholdMemberRow[] }> {
  return listHouseholds(db).map((household) => ({
    ...household,
    members: db
      .prepare('SELECT id, name, is_owner FROM members WHERE household_id = ? ORDER BY id')
      .all(household.id)
      .map((row) => ({ id: Number(row.id), name: String(row.name), owner: Number(row.is_owner) === 1 })),
  }));
}

export class LastOwnerError extends Error {}

/**
 * Deletes a Household with everything it holds and its Members' sign-ins. False when there is no such
 * Household; refused when it holds the last Owner. The shared Catalogue stays, and so do old backups.
 */
export function deleteHousehold(db: Database, clock: Clock, id: number): boolean {
  const household = db.prepare('SELECT name FROM households WHERE id = ?').get(id);
  if (!household) return false;
  const others = Number(db.prepare('SELECT COUNT(*) AS n FROM members WHERE is_owner = 1 AND household_id != ?').get(id)?.n);
  if (others === 0 && db.prepare('SELECT 1 FROM members WHERE is_owner = 1 AND household_id = ?').get(id)) {
    throw new LastOwnerError('The last Owner cannot be removed');
  }
  transaction(db, () => {
    // Trips take their own lines with them; Items are what the rest refers to.
    db.prepare('DELETE FROM trips WHERE household_id = ?').run(id);
    db.prepare('DELETE FROM activity_subjects WHERE activity_id IN (SELECT id FROM activity WHERE household_id = ?)').run(id);
    db.prepare('DELETE FROM activity WHERE household_id = ?').run(id);
    db.prepare('DELETE FROM item_rejected_suggestions WHERE household_id = ?').run(id);
    for (const table of ['items', 'household_pairs', 'settings', 'pushed_offers', 'household_stores', 'household_store_notices', 'invitations']) {
      db.prepare(`DELETE FROM ${table} WHERE household_id = ?`).run(id);
    }
    db.prepare('DELETE FROM members WHERE household_id = ?').run(id);
    db.prepare('DELETE FROM households WHERE id = ?').run(id);
    recordInstallation(db, clock, { kind: 'household_deleted', what: `deleted the Household ${String(household.name)}` });
  });
  return true;
}
