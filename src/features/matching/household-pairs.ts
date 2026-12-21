/**
 * A Household's Match decisions (ADR-0011): pairs of Store product ids, `(store, store_listing_id)`,
 * that are "same" or "not same". They name Stores' own ids rather than Products, so a later merge
 * of Products cannot lose them. The latest decision about a pair is the one kept. Written
 * alongside every decision; nothing reads them yet.
 */
import type { Database } from '../../db/database.ts';
import { pairSubject, type PairChange } from '../activity/decision-changes.ts';
import { recordActivity } from '../activity/activity.ts';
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
): PairChange[] {
  const changes: PairChange[] = [];
  const read = db.prepare('SELECT same FROM household_pairs WHERE household_id = ? AND store_a = ? AND id_a = ? AND store_b = ? AND id_b = ?');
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
      const was = read.get(household, a.store, a.id, b.store, b.id);
      const after = verdict === 'same' ? 1 : 0;
      upsert.run(household, a.store, a.id, b.store, b.id, after);
      changes.push({ a, b, before: was ? (Number(was.same) as 0 | 1) : null, after });
    }
  }
  return changes;
}

/**
 * Writes the Activity entry of a Match decision (ADR-0016), in the decision's transaction: what it
 * was told as, and each pair as it was before. Nothing is written when no pair changed.
 */
export function recordDecision(db: Database, now: Date, what: string, pairs: readonly PairChange[], intent: string): void {
  const changed = pairs.filter((p) => p.before !== p.after);
  if (changed.length === 0) return;
  recordActivity(db, { now: () => now }, { kind: `match_${intent}`, what, changes: [{ type: 'pairs', pairs: changed }], subjects: changed.map(pairSubject) });
}
