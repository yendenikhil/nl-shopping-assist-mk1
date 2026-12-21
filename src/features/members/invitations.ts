/** Invitations (GLOSSARY: Invitation; ADR-0012): usable once, for 7 days; the token is stored only as a hash. */
import { createHash, randomBytes } from 'node:crypto';
import { type Database, transaction } from '../../db/database.ts';
import { recordActivity } from '../activity/activity.ts';
import { createMember } from './members.ts';
import { startSignIn } from './sign-ins.ts';

const VALID_DAYS = 7;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** The Invitation is unknown, used or past its 7 days. */
export class InvalidInvitationError extends Error {}

/** Makes an Invitation to the Member's own Household. Returns its token, which is not stored. */
export function createInvitation(db: Database, member: number, now: Date): { token: string; expiresAt: string } {
  const household = Number(db.prepare('SELECT household_id FROM members WHERE id = ?').get(member)?.household_id);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + VALID_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO invitations (household_id, created_by, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    household,
    member,
    hashToken(token),
    now.toISOString(),
    expiresAt,
  );
  return { token, expiresAt };
}

export interface InvitationPage {
  invitedBy: string;
  household: string;
  /** The Household's current Members. */
  members: string[];
  /** Who runs the Installation. */
  owners: string[];
}

function open(db: Database, token: string, now: Date) {
  return db
    .prepare(
      `SELECT i.id, i.household_id, h.name AS household, m.name AS invited_by
       FROM invitations i JOIN households h ON h.id = i.household_id JOIN members m ON m.id = i.created_by
       WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?`,
    )
    .get(hashToken(token), now.toISOString());
}

const names = (db: Database, where: string, ...params: number[]) =>
  db.prepare(`SELECT name FROM members WHERE ${where} ORDER BY id`).all(...params).map((row) => String(row.name));

/** What the join page shows, or undefined for an Invitation that is unknown, used or expired. */
export function invitationPage(db: Database, token: string, now: Date): InvitationPage | undefined {
  const row = open(db, token, now);
  if (!row) return undefined;
  return {
    invitedBy: String(row.invited_by),
    household: String(row.household),
    members: names(db, 'household_id = ?', Number(row.household_id)),
    owners: names(db, 'is_owner = 1'),
  };
}

/** Uses the Invitation: adds a new Member (never an Owner) to its Household and signs them in. Returns the sign-in token. */
export function joinWithInvitation(
  db: Database,
  token: string,
  input: { name: string; passwordHash: string; now: Date },
): { signIn: string; household: string } {
  return transaction(db, () => {
    const row = open(db, token, input.now);
    if (!row) throw new InvalidInvitationError('Invitation is not valid');
    const used = db.prepare('UPDATE invitations SET used_at = ? WHERE id = ? AND used_at IS NULL').run(input.now.toISOString(), Number(row.id));
    if (used.changes !== 1) throw new InvalidInvitationError('Invitation is not valid');
    const member = createMember(db, { household: Number(row.household_id), name: input.name, passwordHash: input.passwordHash, owner: false, now: input.now });
    recordActivity(db, { now: () => input.now }, {
      kind: 'member_joined',
      what: 'joined the Household',
      changes: [],
      subjects: [],
      undoable: false,
      by: { household: Number(row.household_id), member },
    });
    return { signIn: startSignIn(db, member, input.now), household: String(row.household) };
  });
}

/** Whether a Member of the Household has made an Invitation, used or not. */
export function householdHasInvited(db: Database, household: number): boolean {
  return db.prepare('SELECT 1 FROM invitations WHERE household_id = ? LIMIT 1').get(household) !== undefined;
}
