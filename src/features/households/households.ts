/**
 * Households (GLOSSARY: Household, ADR-0011). One Installation serves one or more; the List, its
 * rejected suggestions, Trips, purchases, settings and Offer alerts belong to one. The current Household is
 * the signed-in Member's (ADR-0012): the sign-in check (members/auth.ts) states it for the length of the
 * request, and this is the one place that reads it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from '../../db/database.ts';

const requestHousehold = new AsyncLocalStorage<number>();

/** Runs `work` for a request of a Member of this Household. */
export function forHousehold<T>(household: number, work: () => T): T {
  return requestHousehold.run(household, work);
}

/** The Household of the request being served, or undefined outside one (the scheduler and the commands). */
export function requestedHousehold(): number | undefined {
  return requestHousehold.getStore();
}

/** The signed-in Member's Household. Only a request that passed the sign-in check has one. */
export function currentHousehold(): number {
  const household = requestHousehold.getStore();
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
