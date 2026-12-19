/**
 * A database as an install had it on the day it stopped importing Checkjebon's dataset: the
 * migrations up to then, what `fill` puts in it, then the rest of the migrations.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { normaliseForSearch } from '../../src/features/catalogue/search-text.ts';

const DIR = new URL('../../migrations/', import.meta.url);
const SWITCH = '202612192008_remove-checkjebon.sql';

export interface OldListing {
  store: 'ah' | 'jumbo' | 'dirk' | 'vomar';
  name: string;
  storeListingId?: string;
  priceCents?: number;
  /** When an import or a Connector last saw it. */
  updatedAt: string;
  /** When a Connector last fetched it live, if ever. */
  liveAt?: string;
  /** The days it has a Price history point for. */
  history?: readonly string[];
}

export interface BeforeTheSwitch {
  listing(listing: OldListing): void;
  /** Records an import of the dataset. */
  imported(at: string): void;
  /** Since when the Store's part of the dataset had not changed. */
  unchangedSince(store: OldListing['store'], at: string): void;
}

export function databaseFromBeforeTheSwitch(fill: (before: BeforeTheSwitch) => void): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  const run = (file: string) => db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  files.filter((f) => f < SWITCH).forEach(run);

  fill({
    listing({ store, name, storeListingId = name, priceCents = 100, updatedAt, liveAt, history = [] }) {
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, live_at)
           VALUES (?, ?, ?, ?, '1 l', '', ?, ?, ?)`,
        )
        .run(store, storeListingId, name, priceCents, normaliseForSearch(name), updatedAt, liveAt ?? null);
      for (const day of history) {
        db.prepare('INSERT INTO price_history (listing_id, price_date, price_cents, recorded_at) VALUES (?, ?, ?, ?)').run(
          lastInsertRowid,
          day,
          priceCents,
          `${day}T07:00:00.000Z`,
        );
      }
    },
    imported(at) {
      db.prepare('INSERT INTO baseline_imports (imported_at, listings) VALUES (?, 1)').run(at);
    },
    unchangedSince(store, at) {
      db.prepare(`UPDATE stores SET catalogue_fingerprint = 'x', catalogue_unchanged_since = ? WHERE code = ?`).run(at, store);
    },
  });

  files.filter((f) => f >= SWITCH).forEach(run);
  return db;
}
