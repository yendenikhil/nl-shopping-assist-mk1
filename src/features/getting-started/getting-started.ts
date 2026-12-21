/**
 * The Getting started card on the List (ADR-0014, #93, #106): how each Store's prices are coming
 * in, a checklist whose ticks come from what the Household has done, and for a Member who joined
 * a first line. Hiding it is per Member; nothing is stored for a Member who has not hidden it, so
 * after an upgrade it shows for everybody, ticked from the data.
 */
import type { Database } from '../../db/database.ts';
import type { StoreCode, StoreRef } from '../../stores.ts';
import { allStores, listingRefsOfStore } from '../catalogue/listings.ts';
import { fillMinutesLeft, fillState, lastSuccessfulRefresh } from '../catalogue/refresh-log.ts';
import { listHouseholds } from '../households/households.ts';
import { listItems } from '../list/running-list.ts';
import { householdHasInvited } from '../members/invitations.ts';
import { householdMembers } from '../members/members.ts';
import { getSettings } from '../settings/settings.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import { isBlocked } from '../connector-status/store-blocks.ts';

/**
 * `filling`: reading prices. `ready`: has its range. `no answer`: tried again later. `refused`: the
 * Store blocked us. `learning`: Jumbo, whose range is never read in full.
 */
export type StoreFillRow =
  | { store: StoreRef; state: 'filling'; minutesLeft: number }
  | { store: StoreRef; state: 'ready' | 'learning'; products: number }
  | { store: StoreRef; state: 'no answer' | 'refused' };

export interface GettingStarted {
  hidden: boolean;
  /** "You joined Thuis with Anna. …", for a Member who joined; null for the Household's first Member. */
  welcome: string | null;
  stores: StoreFillRow[];
  checklist: {
    list: boolean;
    invite: boolean;
    alerts: { done: boolean; topic: string | null };
    branches: boolean;
  };
}

const sentenceList = (names: string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

function fillRow(db: Database, store: StoreRef, now: Date): StoreFillRow {
  if (store.code === 'jumbo') {
    // Jumbo's range is never read in full (ADR-0006): it knows the products someone searched for.
    return isBlocked(db, 'jumbo') ? { store, state: 'refused' } : { store, state: 'learning', products: listingRefsOfStore(db, 'jumbo').length };
  }
  const state = fillState(db, store.code);
  if (state === 'filling') return { store, state, minutesLeft: fillMinutesLeft(db, store.code, now) ?? 1 };
  if (state === 'ready') return { store, state, products: lastSuccessfulRefresh(db, store.code)?.listings ?? 0 };
  return { store, state };
}

/** The Stores the Household uses that are still being filled, with minutes left: for the search page. */
export function storesStillComing(db: Database, household: number, now: Date): Array<{ store: StoreRef; minutesLeft: number }> {
  const names = new Map(allStores(db).map((store) => [store.code, store]));
  return storesInUse(db, household).flatMap((code: StoreCode) => {
    const minutesLeft = fillMinutesLeft(db, code, now);
    return minutesLeft === undefined ? [] : [{ store: names.get(code) ?? { code, name: code }, minutesLeft }];
  });
}

export function gettingStarted(db: Database, household: number, member: number, now: Date): GettingStarted {
  const names = new Map(allStores(db).map((store) => [store.code, store]));
  const used = storesInUse(db, household).map((code) => names.get(code) ?? { code, name: code });
  const settings = getSettings(db, household);
  const members = householdMembers(db, household);
  const others = members.filter((m) => m.id !== member).map((m) => m.name);
  const joined = members.length > 0 && members[0]!.id !== member;
  const householdName = listHouseholds(db).find((h) => h.id === household)?.name ?? '';
  return {
    hidden: db.prepare('SELECT 1 FROM getting_started_hidden WHERE member_id = ?').get(member) !== undefined,
    welcome: joined
      ? `You joined ${householdName} with ${sentenceList(others)}. It compares prices at ${sentenceList(used.map((s) => s.name))}; change this under Settings.`
      : null,
    stores: used.map((store) => fillRow(db, store, now)),
    checklist: {
      list: listItems(db, household).length > 0,
      invite: householdHasInvited(db, household),
      alerts: { done: settings.ntfyServerUrl !== '' && settings.ntfyTopic !== '', topic: settings.ntfyTopic || null },
      branches: Object.keys(settings.homeBranches).length > 0,
    },
  };
}

/** Hides the card for this Member, or shows it again. */
export function setHidden(db: Database, member: number, hidden: boolean): void {
  if (hidden) db.prepare('INSERT OR IGNORE INTO getting_started_hidden (member_id) VALUES (?)').run(member);
  else db.prepare('DELETE FROM getting_started_hidden WHERE member_id = ?').run(member);
}
