/** Invitations (GLOSSARY: Invitation; ADR-0012): usable once, for 7 days; the token is stored only as a hash. */
import { createHash, randomBytes } from 'node:crypto';
import { type Database, transaction } from '../../db/database.ts';
import { recordActivity } from '../activity/activity.ts';
import { recordInstallation } from '../activity/installation-activity.ts';
import { isStoreCode } from '../../stores.ts';
import { allStores } from '../catalogue/listings.ts';
import { createHousehold } from '../households/households.ts';
import { allowedStores, updateStores } from '../stores/chosen-stores.ts';
import { createMember } from './members.ts';
import { startSignIn } from './sign-ins.ts';

const VALID_DAYS = 7;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** The Invitation is unknown, used or past its 7 days. */
export class InvalidInvitationError extends Error {}

/** Makes an Invitation to the Member's own Household. Returns its token, which is not stored. */
export function createInvitation(
  db: Database,
  member: number,
  now: Date,
  { newHousehold = false }: { newHousehold?: boolean } = {},
): { token: string; expiresAt: string } {
  // An Owner's Invitation to a new Household has none yet: its user makes it.
  const household = newHousehold ? null : Number(db.prepare('SELECT household_id FROM members WHERE id = ?').get(member)?.household_id);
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

export interface InvitationStore {
  code: string;
  name: string;
  /** The Owner lets the Installation ask it; an Invitation may only choose these. */
  allowed: boolean;
  /** How many products it already holds: a filled Store is useful at once. */
  products: number;
}

export type InvitationPage =
  | {
      invitedBy: string;
      household: string;
      /** The Household's current Members. */
      members: string[];
      /** Who runs the Installation. */
      owners: string[];
    }
  | { invitedBy: string; newHousehold: true; owners: string[]; stores: InvitationStore[] };

function open(db: Database, token: string, now: Date) {
  return db
    .prepare(
      `SELECT i.id, i.household_id, h.name AS household, m.name AS invited_by
       FROM invitations i LEFT JOIN households h ON h.id = i.household_id JOIN members m ON m.id = i.created_by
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
  if (row.household_id === null) {
    const allowed = new Set(allowedStores(db));
    return {
      invitedBy: String(row.invited_by),
      newHousehold: true,
      owners: names(db, 'is_owner = 1'),
      stores: allStores(db).filter((store) => isStoreCode(store.code) && store.code !== ('lidl' as string)).map((store) => ({
        code: store.code,
        name: store.name,
        allowed: allowed.has(store.code),
        products: Number(db.prepare('SELECT COUNT(*) AS n FROM listings WHERE store = ?').get(store.code)?.n),
      })),
    };
  }
  return {
    invitedBy: String(row.invited_by),
    household: String(row.household),
    members: names(db, 'household_id = ?', Number(row.household_id)),
    owners: names(db, 'is_owner = 1'),
  };
}

/**
 * Uses the Invitation: adds a new Member (never an Owner) to its Household, or, for an Owner's
 * Invitation to a new Household, makes the Household with its first Member, who uses the ticked Stores.
 * Returns the sign-in token.
 */
export function joinWithInvitation(
  db: Database,
  token: string,
  input: { name: string; passwordHash: string; now: Date; household?: string; stores?: unknown },
): { signIn: string; household: string } {
  return transaction(db, () => {
    const row = open(db, token, input.now);
    if (!row) throw new InvalidInvitationError('Invitation is not valid');
    const used = db.prepare('UPDATE invitations SET used_at = ? WHERE id = ? AND used_at IS NULL').run(input.now.toISOString(), Number(row.id));
    if (used.changes !== 1) throw new InvalidInvitationError('Invitation is not valid');
    let household = row.household_id === null ? undefined : Number(row.household_id);
    let name = String(row.household);
    if (household === undefined) {
      if (!input.household) throw new InvalidHouseholdError('Name your Household');
      household = createHousehold(db, input.household);
      name = input.household;
      updateStores(db, household, { used: input.stores }, { now: input.now });
    }
    const member = createMember(db, { household, name: input.name, passwordHash: input.passwordHash, owner: false, now: input.now });
    // What Owners should know about their Installation (ADR-0016): the Household made, and who joined it.
    const clock = { now: () => input.now };
    if (row.household_id === null) recordInstallation(db, clock, { kind: 'household_created', what: `created the Household ${name}`, by: member });
    recordInstallation(db, clock, { kind: 'member_joined', what: `joined the Household ${name}`, by: member });
    recordActivity(db, { now: () => input.now }, {
      kind: 'member_joined',
      what: 'joined the Household',
      changes: [],
      subjects: [],
      undoable: false,
      by: { household, member },
    });
    return { signIn: startSignIn(db, member, input.now), household: name };
  });
}

/** A new Household needs a name. */
export class InvalidHouseholdError extends Error {}

/** Whether a Member of the Household has made an Invitation, used or not. */
export function householdHasInvited(db: Database, household: number): boolean {
  return db.prepare('SELECT 1 FROM invitations WHERE household_id = ? LIMIT 1').get(household) !== undefined;
}
