/**
 * How fresh the Baseline catalogue is (#47, #48). Two checks, because the Checkjebon file carries
 * no date of its own:
 *   - the file's date (when its source last changed it) and the last import's: a file more than
 *     FILE_STALE_AFTER_DAYS old (Checkjebon skips 2 to 5 days at times, so less is normal), or no
 *     import for IMPORT_STALE_AFTER_DAYS (the import runs daily), means the catalogue is out of date;
 *   - each Store's part of the file, fingerprinted at every import: the file changes daily even
 *     while one Store inside it is frozen. While a Store's part stays the same, its catalogue
 *     prices are dated by when it last changed (`toListing` in listings.ts), so the usual stale
 *     rule applies to them; after FROZEN_STORE_AFTER_DAYS every page warns about the Store.
 */
import { createHash } from 'node:crypto';
import type { Database } from '../../db/database.ts';
import type { SourceListing } from '../../price-sources/price-source.ts';
import { isStoreCode, type StoreCode } from '../../stores.ts';
import { allStores } from './listings.ts';

export const FILE_STALE_AFTER_DAYS = 7;
export const IMPORT_STALE_AFTER_DAYS = 2;
export const FROZEN_STORE_AFTER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CatalogueStatus {
  /** When the catalogue was last imported (ISO 8601); null before the first import. */
  importedAt: string | null;
  /** When its file last changed, as the last import learnt it; null when unknown. */
  fileChangedAt: string | null;
  /** No import for IMPORT_STALE_AFTER_DAYS, or the file it read is FILE_STALE_AFTER_DAYS old. */
  stale: boolean;
  /** Stores whose part of the catalogue has not changed for FROZEN_STORE_AFTER_DAYS or more. */
  frozenStores: Array<{ store: { code: StoreCode; name: string }; unchangedSince: string }>;
}

/**
 * Fingerprints each Store's part of the imported dataset. A Store whose part is the same as at the
 * last import keeps its "unchanged since" date; any other gets `seenAt`. Stores absent from the
 * dataset are left as they were.
 */
export function recordStoreFingerprints(db: Database, listings: readonly SourceListing[], seenAt: Date): void {
  const lines = new Map<StoreCode, string[]>();
  for (const l of listings) {
    const own = lines.get(l.store) ?? [];
    own.push(`${l.storeListingId}\t${l.priceCents}\t${l.name}\t${l.sizeText}`);
    lines.set(l.store, own);
  }
  const update = db.prepare(
    `UPDATE stores SET
       catalogue_unchanged_since = CASE WHEN catalogue_fingerprint IS ? THEN catalogue_unchanged_since ELSE ? END,
       catalogue_fingerprint = ?
     WHERE code = ?`,
  );
  for (const [store, own] of lines) {
    const fingerprint = createHash('sha256').update(own.sort().join('\n')).digest('hex');
    update.run(fingerprint, seenAt.toISOString(), fingerprint, store);
  }
}

/** A Store refreshed from the Store itself has no part of the dataset left to be frozen. */
export function forgetStoreFingerprint(db: Database, store: StoreCode): void {
  db.prepare('UPDATE stores SET catalogue_unchanged_since = NULL, catalogue_fingerprint = NULL WHERE code = ?').run(store);
}

export function catalogueStatus(db: Database, now: Date): CatalogueStatus {
  const last = db
    .prepare('SELECT imported_at, file_changed_at FROM baseline_imports ORDER BY imported_at DESC, id DESC LIMIT 1')
    .get() as { imported_at: string; file_changed_at: string | null } | undefined;
  const olderThan = (at: string | null | undefined, days: number) =>
    at != null && now.getTime() - Date.parse(at) >= days * DAY_MS;
  const unchanged = new Map(
    (db.prepare('SELECT code, catalogue_unchanged_since FROM stores').all() as Array<{
      code: StoreCode;
      catalogue_unchanged_since: string | null;
    }>).map((row) => [row.code, row.catalogue_unchanged_since]),
  );
  return {
    importedAt: last?.imported_at ?? null,
    fileChangedAt: last?.file_changed_at ?? null,
    stale:
      olderThan(last?.imported_at, IMPORT_STALE_AFTER_DAYS) ||
      olderThan(last?.file_changed_at, FILE_STALE_AFTER_DAYS),
    frozenStores: allStores(db).flatMap((store) => {
      const since = isStoreCode(store.code) ? unchanged.get(store.code) : undefined;
      return since && olderThan(since, FROZEN_STORE_AFTER_DAYS) ? [{ store, unchangedSince: since }] : [];
    }),
  };
}
