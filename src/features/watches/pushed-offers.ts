/**
 * Which Offers have been pushed. Offers are re-stored on every fetch, so one is recognised by its
 * Listing, validity window and mechanism: next week's Offer, or new terms, count as another Offer,
 * while a reworded description does not.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { Offer } from '../offers/offers.ts';

export function wasPushed(db: Database, offer: Offer): boolean {
  const row = db
    .prepare('SELECT 1 FROM pushed_offers WHERE listing_id = ? AND valid_from = ? AND valid_until = ? AND mechanism = ?')
    .get(...identity(offer));
  return row !== undefined;
}

export function recordPushed(db: Database, offers: readonly Offer[], pushedAt: Date): void {
  transaction(db, () => {
    const insert = db.prepare(
      `INSERT OR IGNORE INTO pushed_offers (listing_id, valid_from, valid_until, mechanism, pushed_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const offer of offers) insert.run(...identity(offer), pushedAt.toISOString());
  });
}

function identity({ listingId, validFrom, validUntil, mechanism }: Offer): [number, string, string, string] {
  return [listingId, validFrom, validUntil, JSON.stringify(mechanism)];
}
