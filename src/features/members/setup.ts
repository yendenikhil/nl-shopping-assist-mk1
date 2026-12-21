/**
 * The first start (ADR-0012, #93): until an Owner exists the app opens on a setup page. On a fresh
 * install it makes the Household and its Owner; on an upgrade it names the Household that already
 * holds the List and makes its Owner. Either way it allows and chooses the ticked Stores.
 */
import { type Database, transaction } from '../../db/database.ts';
import { recordInstallation } from '../activity/installation-activity.ts';
import { createHousehold, type HouseholdRow, listHouseholds, renameHousehold } from '../households/households.ts';
import { allowedStores, storeChoices, updateStores } from '../stores/chosen-stores.ts';
import { createMember, householdHasMembers, ownerExists } from './members.ts';
import { startSignIn } from './sign-ins.ts';

export class InvalidSetupError extends Error {}

export interface SetupState {
  /** 'fresh': no Household yet, one is made. 'upgrade': the existing Household is named. */
  mode: 'fresh' | 'upgrade';
  /** The existing Household, on an upgrade. */
  household?: string;
  stores: Array<{ code: string; name: string; ticked: boolean }>;
}

/**
 * The Household an upgrade names: the one that exists, has no Member and was in use, which an
 * Installation shows by having Stores allowed (the upgrade allowed every Store with Listings).
 * An unused first Household, left by the first migration on a fresh database, is reused by a fresh install.
 */
function emptyHousehold(db: Database): HouseholdRow | undefined {
  return listHouseholds(db).find((household) => !householdHasMembers(db, household.id));
}

/** What the setup page shows, or undefined once an Owner exists and the page is gone. */
export function setupState(db: Database): SetupState | undefined {
  if (ownerExists(db)) return undefined;
  const existing = emptyHousehold(db);
  const upgrade = existing !== undefined && allowedStores(db).length > 0;
  return {
    mode: upgrade ? 'upgrade' : 'fresh',
    ...(upgrade ? { household: existing.name } : {}),
    stores: storeChoices(db, existing?.id ?? 0).map((store) => ({ code: store.code, name: store.name, ticked: store.used })),
  };
}

export interface SetupInput {
  household: string;
  name: string;
  passwordHash: string;
  stores: string[];
  now: Date;
}

/** Makes the Household (or names the existing one) and the first Owner, allows and chooses the Stores, and signs the Owner in. Returns the sign-in token. */
export function completeSetup(db: Database, input: SetupInput): string {
  return transaction(db, () => {
    if (ownerExists(db)) throw new InvalidSetupError('Setup is done');
    const existing = emptyHousehold(db);
    const household = existing?.id ?? createHousehold(db, input.household);
    if (existing) renameHousehold(db, household, input.household);
    updateStores(db, household, { allowed: input.stores, used: input.stores }, { firstStart: true, now: input.now });
    const member = createMember(db, { household, name: input.name, passwordHash: input.passwordHash, owner: true, now: input.now });
    const clock = { now: () => input.now };
    if (!existing) recordInstallation(db, clock, { kind: 'household_created', what: `created the Household ${input.household}`, by: member });
    recordInstallation(db, clock, { kind: 'member_joined', what: `joined the Household ${input.household} as its first Owner`, by: member });
    return startSignIn(db, member, input.now);
  });
}
