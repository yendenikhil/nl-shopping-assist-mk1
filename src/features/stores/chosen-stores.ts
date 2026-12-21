/**
 * Which Stores are asked (GLOSSARY: Allowed, Chosen; ADR-0014). The Installation allows Stores,
 * each Household chooses among the allowed ones, and a Store is asked only when it is allowed and
 * at least one Household chooses it. A fresh install allows and chooses none.
 * Turning a Store off removes nothing: only what is asked changes.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { Connector } from '../../price-sources/price-source.ts';
import { byStoreOrder, isStoreCode, type StoreCode } from '../../stores.ts';
import { allStores } from '../catalogue/listings.ts';
import { blockedStores, clearLastingBlock, healthCheckDue, lastingBlocks } from '../connector-status/store-blocks.ts';

export class InvalidStoresError extends Error {}

const codes = (db: Database, sql: string, ...params: number[]): StoreCode[] =>
  (db.prepare(sql).all(...params) as Array<{ store: StoreCode }>).map((row) => row.store);

/** The Stores the Installation allows. */
export const allowedStores = (db: Database): StoreCode[] => codes(db, 'SELECT store FROM allowed_stores');

/** The Stores this Household has chosen, allowed or not. */
export const chosenStores = (db: Database, household: number): StoreCode[] =>
  codes(db, 'SELECT store FROM household_stores WHERE household_id = ?', household);

/** The Stores to ask: allowed and chosen by at least one Household. */
export function askedStores(db: Database): StoreCode[] {
  return codes(db, 'SELECT DISTINCT a.store FROM allowed_stores a JOIN household_stores h ON h.store = a.store');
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
}

/** Every Store with whether it is allowed and whether this Household uses it. */
export function storeChoices(db: Database, household: number): StoreChoice[] {
  const allowed = new Set(allowedStores(db));
  const used = new Set(chosenStores(db, household));
  const stopped = new Map(lastingBlocks(db).map((block) => [block.store, block.reason]));
  return allStores(db)
    .filter((store) => isStoreCode(store.code) && store.code !== ('lidl' as string))
    .sort(byStoreOrder)
    .map((store) => ({
      ...store,
      allowed: allowed.has(store.code),
      used: used.has(store.code),
      ...(stopped.has(store.code) && !allowed.has(store.code) ? { stoppedBecause: stopped.get(store.code) } : {}),
    }));
}

function storeList(value: unknown, name: string): StoreCode[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && isStoreCode(v))) {
    throw new InvalidStoresError(`${name} must be a list of Store codes`);
  }
  return [...new Set(value as StoreCode[])];
}

/**
 * Changes the allowed Stores and/or this Household's chosen ones; whichever is not given stays.
 * A Household can only choose allowed Stores. All or nothing.
 */
export function updateStores(db: Database, household: number, changes: { allowed?: unknown; used?: unknown }): StoreChoice[] {
  if (changes.allowed === undefined && changes.used === undefined) throw new InvalidStoresError('Nothing to change');
  const allowed = changes.allowed === undefined ? allowedStores(db) : storeList(changes.allowed, 'allowed');
  const used = changes.used === undefined ? undefined : storeList(changes.used, 'used');
  if (used?.some((store) => !allowed.includes(store))) throw new InvalidStoresError('used may only name allowed Stores');
  // Part of the caller's transaction when there is one (the first start makes a Household and its Stores together).
  (db.isTransaction ? (fn: () => void) => fn() : (fn: () => void) => transaction(db, fn))(() => {
    if (changes.allowed !== undefined) {
      db.prepare('DELETE FROM allowed_stores').run();
      for (const store of allowed) db.prepare('INSERT INTO allowed_stores (store) VALUES (?)').run(store);
      // Turning a Store on again is how the Owner lifts a lasting Block.
      for (const store of allowed) clearLastingBlock(db, store);
    }
    if (used) {
      db.prepare('DELETE FROM household_stores WHERE household_id = ?').run(household);
      for (const store of used) db.prepare('INSERT INTO household_stores (household_id, store) VALUES (?, ?)').run(household, store);
    }
  });
  return storeChoices(db, household);
}
