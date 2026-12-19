/**
 * Imports the Baseline catalogue: one Listing per Store entry, upserted, plus one Price history
 * point per Listing for the day, then Matches new Listings to Products. Safe to re-run: a same-day re-run adds no points.
 * A Store that has had a successful Catalogue refresh is left alone: its Listings come from the Store.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { STORE_CODES } from '../../stores.ts';
import { countListings, upsertListing } from './listings.ts';
import { recordPricePoint } from './price-history.ts';
import { recordStoreFingerprints } from './catalogue-freshness.ts';
import { lastSuccessfulRefresh } from './refresh-log.ts';
import { matchUnmatchedListings } from '../matching/products.ts';
import { attachFolderOffers } from '../offers/offer-folder.ts';

export interface ImportResult {
  /** Listings taken from the dataset. */
  listings: number;
  created: number;
  updated: number;
}

export class BaselineImportError extends Error {}

export async function importBaselineCatalogue({ db, clock, priceSources }: AppDeps): Promise<ImportResult> {
  let sourceListings;
  try {
    sourceListings = await priceSources.baseline.fetchListings();
  } catch (error) {
    // Nothing has been written yet, so existing Listings and prices stay intact.
    throw new BaselineImportError(`Baseline catalogue import failed: ${(error as Error).message}`);
  }

  // The file's own date (#47) is a nice-to-have: without it the import still runs.
  const fileChangedAt = await priceSources.baseline.datasetChangedAt?.().catch(() => undefined);

  const seenAt = clock.now();
  return transaction(db, () => {
    // Read inside the transaction, so a refresh finishing meanwhile is not overwritten.
    const refreshed = new Set(STORE_CODES.filter((store) => lastSuccessfulRefresh(db, store) !== undefined));
    const taken = sourceListings.filter((listing) => !refreshed.has(listing.store));
    const before = countListings(db);
    for (const listing of taken) {
      // A price fetched live within the day is kept, and so is its Price history point.
      const priceCents = upsertListing(db, listing, seenAt);
      recordPricePoint(db, { ...listing, priceCents }, seenAt);
    }
    const created = countListings(db) - before;
    matchUnmatchedListings(db, seenAt);
    // Offer folders (#58): an Offer stored for a product the catalogue lacked attaches to its new Listing.
    attachFolderOffers(db);
    recordStoreFingerprints(db, taken, seenAt);
    db.prepare('INSERT INTO baseline_imports (imported_at, listings, file_changed_at) VALUES (?, ?, ?)').run(
      seenAt.toISOString(),
      taken.length,
      fileChangedAt ?? null,
    );
    return { listings: taken.length, created, updated: taken.length - created };
  });
}

/** When the Baseline catalogue was last imported (ISO 8601), or undefined if it never was. */
export function latestBaselineImportAt(db: Database): string | undefined {
  const row = db.prepare('SELECT MAX(imported_at) AS at FROM baseline_imports').get() as { at: string | null };
  return row.at ?? undefined;
}
