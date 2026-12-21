/**
 * Which Offers have been pushed to a Household's topic. Offers are re-stored on every fetch, so one is recognised by its
 * Listing, validity window and mechanism: next week's Offer, or new terms, count as another Offer,
 * while a reworded description does not.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { Offer } from '../offers/offers.ts';

export function wasPushed(db: Database, household: number, offer: Offer): boolean {
  const row = db
    .prepare('SELECT 1 FROM pushed_offers WHERE household_id = ? AND listing_id = ? AND valid_from = ? AND valid_until = ? AND mechanism = ?')
    .get(household, ...identity(offer));
  return row !== undefined;
}

export function recordPushed(db: Database, household: number, offers: readonly Offer[], pushedAt: Date): void {
  transaction(db, () => {
    const insert = db.prepare(
      `INSERT OR IGNORE INTO pushed_offers (household_id, listing_id, valid_from, valid_until, mechanism, pushed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const offer of offers) insert.run(household, ...identity(offer), pushedAt.toISOString());
  });
}

function identity({ listingId, validFrom, validUntil, mechanism }: Offer): [number, string, string, string] {
  return [listingId, validFrom, validUntil, JSON.stringify(mechanism)];
}
