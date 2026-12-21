/**
 * A Household's Match decisions (ADR-0011): pairs of Store product ids, `(store, store_listing_id)`,
 * that are "same" or "not same". They name Stores' own ids rather than Products, so a later merge
 * of Products cannot lose them. The latest decision about a pair is the one kept. Written
 * alongside every decision; nothing reads them yet.
 */
import type { Database } from '../../db/database.ts';
import type { Listing } from '../catalogue/listings.ts';

type Ref = { store: string; id: string };

const ref = (listing: Listing): Ref => ({ store: listing.store.code, id: listing.storeListingId });

/** Records the verdict between every `listing` and every `other`; a Listing is never paired with itself. */
export function recordPairs(
  db: Database,
  household: number,
  verdict: 'same' | 'not_same',
  listings: readonly Listing[],
  others: readonly Listing[],
): void {
  const upsert = db.prepare(
    `INSERT INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (household_id, store_a, id_a, store_b, id_b) DO UPDATE SET same = excluded.same`,
  );
  for (const listing of listings) {
    for (const other of others) {
      if (listing.id === other.id) continue;
      const x = ref(listing);
      const y = ref(other);
      const [a, b] = x.store < y.store || (x.store === y.store && x.id < y.id) ? [x, y] : [y, x];
      upsert.run(household, a.store, a.id, b.store, b.id, verdict === 'same' ? 1 : 0);
    }
  }
}
