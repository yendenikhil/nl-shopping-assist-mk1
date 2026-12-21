/**
 * Whether prices may be old: a Store whose last successful Catalogue refresh is more than
 * PRICES_OLD_AFTER_DAYS ago, or that never had one, is named on every page (public/banner.js). The refresh
 * is weekly, so a Store gets there only once a run failed or was missed.
 */
import type { Database } from '../../db/database.ts';
import { isStoreCode, STORE_CODES, type StoreRef } from '../../stores.ts';
import { allStores } from './listings.ts';
import { lastSuccessfulRefresh } from './refresh-log.ts';

export const PRICES_OLD_AFTER_DAYS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CatalogueStatus {
  /** The Stores whose prices may be old, in the order Stores are shown. */
  storesWithOldPrices: Array<{
    store: StoreRef;
    /** The last successful refresh (ISO 8601); null when there never was one. */
    refreshedAt: string | null;
  }>;
}

export function catalogueStatus(db: Database, now: Date, stores: readonly string[] = STORE_CODES): CatalogueStatus {
  return {
    storesWithOldPrices: allStores(db).flatMap((store) => {
      // Lidl left the app, and a Store the Household does not use is not its business (ADR-0014).
      if (!isStoreCode(store.code) || !stores.includes(store.code)) return [];
      const refreshedAt = lastSuccessfulRefresh(db, store.code)?.at ?? null;
      const fresh = refreshedAt !== null && now.getTime() - Date.parse(refreshedAt) <= PRICES_OLD_AFTER_DAYS * DAY_MS;
      return fresh ? [] : [{ store, refreshedAt }];
    }),
  };
}
