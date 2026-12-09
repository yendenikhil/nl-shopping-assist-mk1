/**
 * Imports the Baseline catalogue: one Listing per Store entry, upserted, plus one Price history
 * point per Listing for the day, then Matches new Listings to Products. Safe to re-run: a same-day re-run adds no points.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { countListings, upsertListing } from './listings.ts';
import { recordPricePoint } from './price-history.ts';
import { matchUnmatchedListings } from '../matching/products.ts';

export interface ImportResult {
  /** Listings in the imported dataset. */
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

  const seenAt = clock.now();
  return transaction(db, () => {
    const before = countListings(db);
    for (const listing of sourceListings) {
      // A price fetched live within the day is kept, and so is its Price history point.
      const priceCents = upsertListing(db, listing, seenAt);
      recordPricePoint(db, { ...listing, priceCents }, seenAt);
    }
    const created = countListings(db) - before;
    matchUnmatchedListings(db, seenAt);
    db.prepare('INSERT INTO baseline_imports (imported_at, listings) VALUES (?, ?)').run(
      seenAt.toISOString(),
      sourceListings.length,
    );
    return { listings: sourceListings.length, created, updated: sourceListings.length - created };
  });
}

/** When the Baseline catalogue was last imported (ISO 8601), or undefined if it never was. */
export function latestBaselineImportAt(db: Database): string | undefined {
  const row = db.prepare('SELECT MAX(imported_at) AS at FROM baseline_imports').get() as { at: string | null };
  return row.at ?? undefined;
}
