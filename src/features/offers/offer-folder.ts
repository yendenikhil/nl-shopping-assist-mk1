/**
 * Storage for Offer folders (GLOSSARY: Offer folder): a Store's whole week of Offers, whatever
 * the household buys. Store-independent: the AH, Dirk and Jumbo Connectors all return
 * `FolderOffer`s and the same rules apply.
 *
 * - A fetch replaces that Store's whole folder (so running it twice never duplicates, and an
 *   Offer the Store stopped running goes). A failed fetch never gets here, so the last folder stays.
 * - A folder Offer on a product the catalogue has is on that Listing (`offers.listing_id`), so it
 *   counts everywhere Offers count (search, autocomplete, the List, Validation).
 * - On a product the catalogue lacks it is stored without a Listing, keeping the Store's id, name
 *   and link, and attaches when a Listing with that Store id appears (`attachFolderOffers`, run
 *   after every Catalogue refresh and Connector refresh).
 * - A group Offer has no product, so it never attaches: it is kept for browsing.
 * - An Offer past its last day is not read (`runningFolder`), like every Offer.
 */
import type { Database } from '../../db/database.ts';
import type { FolderOffer, LoyaltyCard, OfferMechanism } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
import { findListingIdByStoreId } from '../catalogue/listings.ts';
import { householdDay } from '../catalogue/price-history.ts';

/** Replaces the Store's folder with `offers`; returns how many are stored. */
export function replaceFolder(db: Database, store: StoreCode, offers: readonly FolderOffer[], fetchedAt: Date): number {
  db.prepare("DELETE FROM offers WHERE source = 'folder' AND store = ?").run(store);
  const insert = db.prepare(
    `INSERT INTO offers (listing_id, source, store, store_listing_id, name, url, mechanism, description, valid_from, valid_until, loyalty_card, fetched_at)
     VALUES (?, 'folder', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let stored = 0;
  for (const offer of offers) {
    if (offer.store !== store) continue;
    const listingId = offer.storeListingId === undefined ? undefined : findListingIdByStoreId(db, store, offer.storeListingId);
    const mechanism = offer.mechanism === null ? null : JSON.stringify(offer.mechanism);
    insert.run(
      listingId ?? null,
      store,
      offer.storeListingId ?? null,
      offer.name,
      offer.url,
      mechanism,
      offer.description,
      offer.validFrom,
      offer.validUntil,
      offer.loyaltyCard,
      fetchedAt.toISOString(),
    );
    stored += 1;
  }
  return stored;
}

/** Gives every folder Offer without a Listing the Listing its Store id now names, if the catalogue has it. */
export function attachFolderOffers(db: Database): number {
  const unattached = db
    .prepare('SELECT id, store, store_listing_id FROM offers WHERE listing_id IS NULL AND store_listing_id IS NOT NULL')
    .all() as unknown as Array<{ id: number; store: StoreCode; store_listing_id: string }>;
  const attach = db.prepare('UPDATE offers SET listing_id = ? WHERE id = ?');
  let attached = 0;
  for (const row of unattached) {
    const listingId = findListingIdByStoreId(db, row.store, row.store_listing_id);
    if (listingId === undefined) continue;
    attach.run(listingId, row.id);
    attached += 1;
  }
  return attached;
}

/** An Offer of a Store's folder, with its Listing when the catalogue has the product. */
export interface FolderEntry {
  store: StoreCode;
  name: string;
  url: string | null;
  /** The Listing it is on; null for a product the catalogue lacks and for a group. */
  listingId: number | null;
  mechanism: OfferMechanism | null;
  description: string;
  validFrom: string;
  validUntil: string;
  loyaltyCard: LoyaltyCard | null;
}

/** The folder Offers running on the household's day of `now`, by Store then in the order stored. */
export function runningFolder(db: Database, now: Date): FolderEntry[] {
  const today = householdDay(now);
  const rows = db
    .prepare(
      `SELECT listing_id, store, name, url, mechanism, description, valid_from, valid_until, loyalty_card
       FROM offers WHERE source = 'folder' AND valid_from <= ? AND valid_until >= ? ORDER BY store, id`,
    )
    .all(today, today) as unknown as Array<{
    listing_id: number | null;
    store: StoreCode;
    name: string;
    url: string | null;
    mechanism: string | null;
    description: string;
    valid_from: string;
    valid_until: string;
    loyalty_card: LoyaltyCard | null;
  }>;
  return rows.map((row) => ({
    store: row.store,
    name: row.name,
    url: row.url,
    listingId: row.listing_id,
    mechanism: row.mechanism === null ? null : (JSON.parse(row.mechanism) as OfferMechanism),
    description: row.description,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    loyaltyCard: row.loyalty_card,
  }));
}
