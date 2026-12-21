/** Members (GLOSSARY: Member, Owner; ADR-0012): who they are and which Household they belong to. */
import type { Clock } from '../../clock.ts';
import { type Database, transaction } from '../../db/database.ts';
import { recordActivity } from '../activity/activity.ts';
import { recordInstallation } from '../activity/installation-activity.ts';

export class NameTakenError extends Error {}

/** Whether the Installation has an Owner: until then it opens on the setup page. */
export function ownerExists(db: Database): boolean {
  return db.prepare('SELECT 1 FROM members WHERE is_owner = 1 LIMIT 1').get() !== undefined;
}

/** Whether the Household has any Member. */
export function householdHasMembers(db: Database, household: number): boolean {
  return db.prepare('SELECT 1 FROM members WHERE household_id = ? LIMIT 1').get(household) !== undefined;
}

/** Adds a Member; their name is unique in the Installation whatever the case. */
export function createMember(
  db: Database,
  member: { household: number; name: string; passwordHash: string; owner: boolean; now: Date },
): number {
  try {
    const result = db
      .prepare('INSERT INTO members (household_id, name, password_hash, is_owner, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(member.household, member.name, member.passwordHash, member.owner ? 1 : 0, member.now.toISOString());
    return Number(result.lastInsertRowid);
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: members\.name/.test(error.message)) throw new NameTakenError('That name is taken');
    throw error;
  }
}

export class CannotRemoveError extends Error {}

export interface HouseholdMember {
  id: number;
  name: string;
  owner: boolean;
}

/** The Household's Members, first joined first. */
export function householdMembers(db: Database, household: number): HouseholdMember[] {
  return db
    .prepare('SELECT id, name, is_owner FROM members WHERE household_id = ? ORDER BY id')
    .all(household)
    .map((row) => ({ id: Number(row.id), name: String(row.name), owner: Number(row.is_owner) === 1 }));
}

/** Whether this Member is an Owner. */
export function isOwner(db: Database, member: number): boolean {
  return Number(db.prepare('SELECT is_owner FROM members WHERE id = ?').get(member)?.is_owner) === 1;
}

const ownerCount = (db: Database) => Number(db.prepare('SELECT COUNT(*) AS n FROM members WHERE is_owner = 1').get()?.n);

/** Makes the Member an Owner or takes the right away. False for an unknown Member; the last Owner cannot lose it. */
export function setOwner(db: Database, clock: Clock, member: number, owner: boolean): boolean {
  const row = db.prepare('SELECT name FROM members WHERE id = ?').get(member);
  if (!row) return false;
  if (!owner && isOwner(db, member) && ownerCount(db) <= 1) throw new CannotRemoveError('The last Owner cannot lose the right');
  transaction(db, () => {
    db.prepare('UPDATE members SET is_owner = ? WHERE id = ?').run(owner ? 1 : 0, member);
    recordInstallation(db, clock, { kind: owner ? 'owner_made' : 'owner_taken', what: owner ? `made ${String(row.name)} an Owner` : `took the Owner right from ${String(row.name)}` });
  });
  return true;
}

/**
 * Removes a Member: their sign-ins end with them and the Household's data stays. `household` limits it
 * to that Household's Members (a Member removes their own people; an Owner passes none). Returns
 * false when there is no such Member; the last Owner of the Installation cannot be removed.
 */
export function removeMember(db: Database, clock: Clock, household: number | undefined, member: number): boolean {
  const row = db.prepare('SELECT is_owner, name, household_id FROM members WHERE id = ?').get(member);
  if (!row || (household !== undefined && Number(row.household_id) !== household)) return false;
  if (Number(row.is_owner) === 1 && ownerCount(db) <= 1) {
    throw new CannotRemoveError('The last Owner cannot be removed');
  }
  transaction(db, () => {
    // Who did it and who went are Activity entries, which nobody can undo (ADR-0016).
    recordActivity(db, clock, { kind: 'member_removed', what: `removed ${String(row.name)} from the Household`, changes: [], subjects: [], undoable: false });
    const home = db.prepare('SELECT name FROM households WHERE id = ?').get(Number(row.household_id));
    recordInstallation(db, clock, { kind: 'member_removed', what: `removed ${String(row.name)} from the Household ${String(home?.name)}` });
    db.prepare('DELETE FROM members WHERE id = ?').run(member);
  });
  return true;
}
