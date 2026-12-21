/**
 * Households (GLOSSARY: Household, ADR-0011). One Installation serves one or more; the List, its
 * rejected suggestions, Trips, purchases, settings and Offer alerts belong to one. Until people sign in, the current
 * Household is always Household 1; once they do, this is the one place that learns it from the request.
 */
import type { Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';

/** The existing household's id: what the first migration made it. */
export const FIRST_HOUSEHOLD = 1;

/** The Household the request is for. */
export function currentHousehold(deps: AppDeps): number {
  return deps.householdId ?? FIRST_HOUSEHOLD;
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
