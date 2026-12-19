/**
 * The live Jumbo search behind autocomplete (#82). Jumbo's range may not be crawled (ADR-0006), so
 * a Jumbo product the catalogue lacks comes in here, when the shopper searches for it. What Jumbo
 * answers is kept as Listings, fetched live, and matched to Products.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { type Connector, type SourceListing, StoreBlockedError } from '../../price-sources/price-source.ts';
import { findListingById, findListingIdByStoreId, upsertListing } from '../catalogue/listings.ts';
import { recordPricePoint } from '../catalogue/price-history.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { matchUnmatchedListings } from '../matching/products.ts';
import { attachFolderOffers } from '../offers/offer-folder.ts';
import { autocomplete, type Candidate, candidatesBeyond } from './autocomplete.ts';

/** Shorter search text than this is not worth asking Jumbo about. */
const MIN_QUERY_LENGTH = 3;
/** How long one answer serves the same search text, so that it is not asked again. */
const REPEAT_AFTER_MS = 10 * 60 * 1000;
/** How long nothing new is asked after Jumbo blocked us: each pause in typing must not be a retry. */
const PAUSE_AFTER_BLOCK_MS = 60 * 60 * 1000;

interface Asked {
  at: number;
  /** The ids of the Listings Jumbo answered with; pending while it is asked. */
  ids: Promise<number[]>;
}

/**
 * The live search of one app, which remembers what it was asked: what Jumbo's answer to `query`
 * adds to the local Candidates.
 */
export function jumboSearch({ db, clock, priceSources }: AppDeps): (query: string) => Promise<Candidate[]> {
  const recent = new Map<string, Asked>();
  let pausedUntil = 0;

  /** Asks Jumbo and stores the answer. A failing Jumbo answers nothing: the local Candidates stand. */
  const request = (connector: Connector, text: string): Promise<number[]> =>
    connector.search(text).then(
      (found) => {
        markConnectorWorking(db, connector.store);
        return keep(db, found, clock.now());
      },
      (error: Error) => {
        markConnectorBroken(db, connector.store, error.message, clock.now());
        if (error instanceof StoreBlockedError) pausedUntil = clock.now().getTime() + PAUSE_AFTER_BLOCK_MS;
        return [];
      },
    );

  const ask = (connector: Connector, text: string): Promise<number[]> => {
    const now = clock.now().getTime();
    for (const [key, asked] of recent) if (now - asked.at >= REPEAT_AFTER_MS) recent.delete(key);
    const known = recent.get(text);
    if (known) return known.ids;
    if (now < pausedUntil) return Promise.resolve([]);
    const ids = request(connector, text);
    recent.set(text, { at: now, ids });
    return ids;
  };

  return async (query) => {
    const connector = priceSources.connectors.find((c) => c.store === 'jumbo');
    const text = query.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!connector || text.length < MIN_QUERY_LENGTH) return [];
    // What the page already shows: read before Jumbo's answer is stored.
    const shown = autocomplete(db, query);
    const ids = await ask(connector, text);
    return candidatesBeyond(db, shown, ids.flatMap((id) => findListingById(db, id) ?? []));
  };
}

/** Stores Jumbo's answer; returns the Listings' ids, those new to the catalogue first. */
function keep(db: Database, listings: readonly SourceListing[], seenAt: Date): number[] {
  return transaction(db, () => {
    const created: number[] = [];
    const updated: number[] = [];
    for (const listing of listings) {
      const known = findListingIdByStoreId(db, listing.store, listing.storeListingId);
      upsertListing(db, listing, seenAt, { live: true });
      recordPricePoint(db, listing, seenAt);
      if (known === undefined) created.push(findListingIdByStoreId(db, listing.store, listing.storeListingId)!);
      else updated.push(known);
    }
    // Matching reads the whole catalogue: only a new Listing needs it.
    if (created.length > 0) {
      matchUnmatchedListings(db, seenAt);
      attachFolderOffers(db);
    }
    return [...created, ...updated];
  });
}
