/** Members (GLOSSARY: Member, Owner; ADR-0012): who they are and which Household they belong to. */
import type { Database } from '../../db/database.ts';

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
