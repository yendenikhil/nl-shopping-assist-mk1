/**
 * Which Stores are asked (GLOSSARY: Allowed, Chosen; ADR-0014). The Installation allows Stores,
 * each Household chooses among the allowed ones, and a Store is asked only when it is allowed and
 * at least one Household chooses it. A fresh install allows and chooses none.
 * Turning a Store off removes nothing: only what is asked changes.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { Connector } from '../../price-sources/price-source.ts';
import { byStoreOrder, isStoreCode, STORE_CODES, type StoreCode, type StoreRef } from '../../stores.ts';
import { recordActivity } from '../activity/activity.ts';
import { recordInstallation } from '../activity/installation-activity.ts';
import { allStores } from '../catalogue/listings.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { blockedStores, clearLastingBlock, healthCheckDue, type LastingBlock, lastingBlocks, restoreLastingBlock } from '../connector-status/store-blocks.ts';
import { currentNotices, withdrawnStores } from '../updates/update-check.ts';
import type { BrokenNotice, WithdrawnNotice } from '../updates/notices.ts';
import { fillState, type FillState, lastSuccessfulRefresh, recordFirstAsked } from '../catalogue/refresh-log.ts';

export class InvalidStoresError extends Error {}

const codes = (db: Database, sql: string, ...params: number[]): StoreCode[] =>
  (db.prepare(sql).all(...params) as Array<{ store: StoreCode }>).map((row) => row.store);

/** The Stores the Installation allows: never a Withdrawn one (ADR-0015), whatever the table holds. */
export function allowedStores(db: Database): StoreCode[] {
  const withdrawn = withdrawnStores(db);
  return codes(db, 'SELECT store FROM allowed_stores').filter((store) => !withdrawn.includes(store));
}

/** The Stores this Household has chosen, allowed or not. */
export const chosenStores = (db: Database, household: number): StoreCode[] =>
  codes(db, 'SELECT store FROM household_stores WHERE household_id = ?', household);

/**
 * The Stores this Household uses: chosen by it and allowed, in the order Stores are shown. The
 * Household sees only these (ADR-0014); every other Store keeps its data and is simply not shown.
 */
export function storesInUse(db: Database, household: number): StoreCode[] {
  const allowed = new Set(allowedStores(db));
  return chosenStores(db, household)
    .filter((store) => allowed.has(store))
    .sort((a, b) => STORE_CODES.indexOf(a) - STORE_CODES.indexOf(b));
}

/** The Stores this Household does not use: every Store that is not chosen or not allowed. */
export function storesNotInUse(db: Database, household: number): StoreCode[] {
  const used = new Set(storesInUse(db, household));
  return STORE_CODES.filter((store) => !used.has(store));
}

/** The Stores to ask: allowed and chosen by at least one Household. */
export function askedStores(db: Database): StoreCode[] {
  const allowed = new Set(allowedStores(db));
  return codes(db, 'SELECT DISTINCT store FROM household_stores').filter((store) => allowed.has(store));
}

/** The Connectors of the Stores to ask: not one that has blocked us, which only gets its health check. */
export function askedConnectors({ db, priceSources }: Pick<AppDeps, 'db' | 'priceSources'>): Connector[] {
  const asked = new Set(askedStores(db));
  const blocked = new Set(blockedStores(db));
  return priceSources.connectors.filter((connector) => asked.has(connector.store) && !blocked.has(connector.store));
}

/** The Connectors to health-check now: those to ask, and the blocked ones whose daily check is due. */
export function healthCheckConnectors({ db, priceSources, clock }: Pick<AppDeps, 'db' | 'priceSources' | 'clock'>): Connector[] {
  const asked = new Set(askedStores(db));
  return priceSources.connectors.filter(
    (connector) => asked.has(connector.store) && (!blockedStores(db).includes(connector.store) || healthCheckDue(db, connector.store, clock.now())),
  );
}

export interface StoreChoice {
  code: StoreCode;
  name: string;
  /** The Installation allows it. */
  allowed: boolean;
  /** This Household uses it ("Stores we use"). */
  used: boolean;
  /** Why the Installation stopped asking it, after a lasting Block; until the Owner allows it again. */
  stoppedBecause?: string;
  /** A `withdrawn` notice (or a release without its Connector) stopped it; it cannot be allowed (ADR-0015). */
  withdrawn?: WithdrawnNotice;
  /** A `broken` notice, for a Household that chose the Store and for Owners (ADR-0015). */
  broken?: BrokenNotice;
  /** For a Store being asked: how its first fill goes, for the Getting started card (ADR-0014). */
  fill?: FillState;
}

/** Every Store with whether it is allowed and whether this Household uses it. */
export function storeChoices(db: Database, household: number, { owner = false }: { owner?: boolean } = {}): StoreChoice[] {
  const notices = currentNotices(db);
  const allowed = new Set(allowedStores(db));
  const used = new Set(chosenStores(db, household));
  const asked = new Set(askedStores(db));
  const stopped = new Map(lastingBlocks(db).map((block) => [block.store, block.reason]));
  return allStores(db)
    .filter((store) => isStoreCode(store.code) && store.code !== ('lidl' as string))
    .sort(byStoreOrder)
    .map((store) => ({
      ...store,
      allowed: allowed.has(store.code),
      used: used.has(store.code),
      ...(notices[store.code as StoreCode]?.withdrawn ? { withdrawn: notices[store.code as StoreCode]!.withdrawn } : {}),
      ...(notices[store.code as StoreCode]?.broken && (owner || used.has(store.code)) ? { broken: notices[store.code as StoreCode]!.broken } : {}),
      ...(asked.has(store.code) ? { fill: fillState(db, store.code) } : {}),
      ...(stopped.has(store.code) && !allowed.has(store.code) ? { stoppedBecause: stopped.get(store.code) } : {}),
    }));
}

/** A Store the Household chose that the Owner no longer allows: it keeps the choice, unused. */
export interface StoreNotice {
  store: StoreRef;
  reason: 'not_allowed';
}

/** What the Household has not been told yet: chosen Stores the Owner stopped allowing. */
export function pendingNotices(db: Database, household: number): StoreNotice[] {
  const allowed = new Set(allowedStores(db));
  const told = new Set(codes(db, 'SELECT store FROM household_store_notices WHERE household_id = ?', household));
  return allStores(db)
    .filter((store) => isStoreCode(store.code) && chosenStores(db, household).includes(store.code) && !allowed.has(store.code) && !told.has(store.code))
    .map((store) => ({ store, reason: 'not_allowed' }));
}

/** Records that the Household has been told: it is not told again until the Store has been allowed and stopped once more. */
export function markNoticesTold(db: Database, household: number): void {
  for (const { store } of pendingNotices(db, household)) {
    db.prepare('INSERT OR IGNORE INTO household_store_notices (household_id, store) VALUES (?, ?)').run(household, store.code);
  }
}

function storeList(value: unknown, name: string): StoreCode[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && isStoreCode(v))) {
    throw new InvalidStoresError(`${name} must be a list of Store codes`);
  }
  return [...new Set(value as StoreCode[])];
}

/**
 * Changes the allowed Stores and/or this Household's chosen ones; whichever is not given stays.
 * A Household can only choose allowed Stores, and keeps at least one unless it is the `firstStart`
 * (which may start with none, and ticks exactly the Stores it ticks). All or nothing.
 */
export function updateStores(
  db: Database,
  household: number,
  changes: { allowed?: unknown; used?: unknown },
  { now, firstStart = false, record = false, owner = false }: { now: Date; firstStart?: boolean; record?: boolean; owner?: boolean },
): StoreChoice[] {
  if (changes.allowed === undefined && changes.used === undefined) throw new InvalidStoresError('Nothing to change');
  const allowed = changes.allowed === undefined ? allowedStores(db) : storeList(changes.allowed, 'allowed');
  const used = changes.used === undefined ? undefined : storeList(changes.used, 'used');
  if (used?.some((store) => !allowed.includes(store))) throw new InvalidStoresError('used may only name allowed Stores');
  if (used?.length === 0 && !firstStart) throw new InvalidStoresError('A Household keeps at least one Store');
  const withdrawn = withdrawnStores(db);
  if (allowed.some((store) => withdrawn.includes(store))) throw new InvalidStoresError('A Withdrawn Store cannot be allowed');
  const askedBefore = askedStores(db);
  const allowedBefore = allowedStores(db);
  const chosenBefore = chosenStores(db, household);
  // Part of the caller's transaction when there is one (the first start makes a Household and its Stores together).
  (db.isTransaction ? (fn: () => void) => fn() : (fn: () => void) => transaction(db, fn))(() => {
    if (changes.allowed !== undefined) {
      db.prepare('DELETE FROM allowed_stores').run();
      for (const store of allowed) db.prepare('INSERT INTO allowed_stores (store) VALUES (?)').run(store);
      // Turning a Store on again is how the Owner lifts a lasting Block.
      for (const store of allowed) clearLastingBlock(db, store);
      // A Store allowed again may tell the Households again when it next stops.
      for (const store of allowed) db.prepare('DELETE FROM household_store_notices WHERE store = ?').run(store);
      // The Owner's allowing is the Installation activity (ADR-0016), one entry for each Store turned on or off.
      if (record) {
        const names = new Map(allStores(db).map((store) => [store.code, store.name]));
        for (const store of STORE_CODES) {
          if (allowed.includes(store) === allowedBefore.includes(store)) continue;
          recordInstallation(db, { now: () => now }, {
            kind: allowed.includes(store) ? 'store_allowed' : 'store_not_allowed',
            what: `${allowed.includes(store) ? 'allowed' : 'no longer allowed'} ${names.get(store) ?? store}`,
          });
        }
      }
    }
    if (used) {
      // A choice of a Store that is not allowed stays, unused, until it is allowed again (ADR-0014).
      const notAllowed = firstStart ? [] : chosenStores(db, household).filter((store) => !allowed.includes(store));
      db.prepare('DELETE FROM household_stores WHERE household_id = ?').run(household);
      for (const store of notAllowed) db.prepare('INSERT INTO household_stores (household_id, store) VALUES (?, ?)').run(household, store);
      for (const store of used) db.prepare('INSERT OR IGNORE INTO household_stores (household_id, store) VALUES (?, ?)').run(household, store);
    }
    // The Household's own choice is an Activity entry (ADR-0016); the Owner's allowing is the Installation activity.
    if (record && used) {
      const chosenAfter = chosenStores(db, household);
      const same = chosenBefore.length === chosenAfter.length && chosenBefore.every((store) => chosenAfter.includes(store));
      if (!same) {
        const names = new Map(allStores(db).map((store) => [store.code, store.name]));
        const told = (list: StoreCode[]) => (list.length ? list.map((code) => names.get(code) ?? code).join(', ') : 'none');
        recordActivity(db, { now: () => now }, {
          kind: 'stores_changed',
          what: `changed the Stores we use to ${told(chosenAfter.sort((a, b) => STORE_CODES.indexOf(a) - STORE_CODES.indexOf(b)))}`,
          changes: [{ type: 'stores', before: chosenBefore, after: chosenAfter }],
          subjects: ['stores'],
        });
      }
    }
    // A Store asked again whose last successful refresh is old is refreshed once on the coming night (ADR-0014).
    for (const store of askedStores(db)) {
      if (askedBefore.includes(store)) continue;
      recordFirstAsked(db, store, now);
      const last = lastSuccessfulRefresh(db, store);
      if (last && now.getTime() - Date.parse(last.at) > CATCH_UP_AFTER_MS) {
        db.prepare('INSERT OR REPLACE INTO store_catch_ups (store, since) VALUES (?, ?)').run(store, now.toISOString());
      }
    }
  });
  return storeChoices(db, household, { owner });
}

/** A Store brought back after longer than a week and a day since its last refresh is caught up. */
const CATCH_UP_AFTER_MS = 8 * 24 * 3_600_000;

export interface RefusedStore {
  store: StoreCode;
  error: string;
}

/**
 * As `updateStores`, then one health check at once of each Store the Owner has allowed again after
 * a lasting Block (ADR-0014). A pass lets the Store resume. A failure keeps it off, as before, with
 * no new 14 days of checks; the Owner is told in `refused`.
 */
export async function updateStoresAndCheck(
  deps: Pick<AppDeps, 'db' | 'clock' | 'priceSources'>,
  household: number,
  changes: { allowed?: unknown; used?: unknown },
  owner = false,
): Promise<{ stores: StoreChoice[]; refused: RefusedStore[] }> {
  const { db, clock } = deps;
  const lasting = lastingBlocks(db);
  let stores = updateStores(db, household, changes, { now: clock.now(), record: true, owner });
  const refused: RefusedStore[] = [];
  const againAllowed = lasting.filter((block: LastingBlock) => allowedStores(db).includes(block.store));
  for (const block of againAllowed) {
    const connector = deps.priceSources.connectors.find((c) => c.store === block.store);
    const health = connector
      ? await connector.healthCheck().catch((error: Error) => ({ ok: false as const, error: error.message }))
      : { ok: false as const, error: `No Connector for "${block.store}"` };
    if (health.ok) {
      markConnectorWorking(db, block.store);
    } else {
      markConnectorBroken(db, block.store, health.error, clock.now());
      restoreLastingBlock(db, block);
      refused.push({ store: block.store, error: health.error });
    }
  }
  if (refused.length > 0) stores = storeChoices(db, household);
  return { stores, refused };
}
