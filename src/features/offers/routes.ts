import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { allStores, findListingById } from '../catalogue/listings.ts';
import { fetchOffersDaily } from './offer-fetch.ts';
import { runningFolder } from './offer-folder.ts';
import { runningOffers } from './offers.ts';
import { normaliseForSearch } from '../catalogue/search-text.ts';
import type { StoreCode } from '../../stores.ts';

/** Where a Store shows its Offers: the link for an Offer with none of its own (a group Offer). */
const OFFERS_PAGE: Record<StoreCode, string> = {
  ah: 'https://www.ah.nl/bonus',
  jumbo: 'https://www.jumbo.com/aanbiedingen',
  dirk: 'https://www.dirk.nl/aanbiedingen',
  lidl: 'https://www.lidl.nl/c/aanbiedingen/a10006065',
  vomar: 'https://www.vomar.nl/aanbiedingen',
};

export function offerRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Run the daily Offer fetch now. Also run daily by the scheduler (see README). */
  routes.post('/offers/fetch', async (c) => c.json(await fetchOffersDaily(deps)));

  /** Offers running today, with their Listing. */
  routes.get('/offers', (c) => {
    const offers = runningOffers(deps.db, deps.clock.now()).flatMap((offer) => {
      const listing = findListingById(deps.db, offer.listingId);
      if (!listing) return [];
      const { listingId, ...terms } = offer;
      return [{ listingId, store: listing.store, name: listing.name, priceCents: listing.priceCents, ...terms }];
    });
    return c.json({ offers });
  });

  /**
   * The Offer folders' Offers running today, whatever the household buys: GET /api/offers/folder.
   * `listingId` is the Listing the Offer is on; null for a product the catalogue lacks (it attaches
   * once the catalogue has it) and for a group Offer (browsing only). `mechanism` is null when the
   * Store's text is not one.
   */
  routes.get('/offers/folder', (c) => {
    const stores = new Map(allStores(deps.db).map((store) => [store.code, store]));
    const offers = runningFolder(deps.db, deps.clock.now()).flatMap(({ store, ...offer }) => {
      const known = stores.get(store);
      return known ? [{ store: { code: known.code, name: known.name }, ...offer }] : [];
    });
    return c.json({ offers });
  });

  /**
   * This week's Offers, the Offers tab: GET /api/offers/this-week?q= -> { stores: [{ store: { code,
   * name, url }, offers }] }. The folder Offers running today by Store (Stores without a match are
   * left out), searched by name (the Offer's, or its Listing's; case and accents ignored).
   * `inCatalogue` is true when the Offer is on a Listing, which "+ add to List" adds with
   * POST /api/list/items { listingId }. Not in the catalogue (a product the catalogue lacks, a
   * group Offer): `listingId` null, no adding; `url` is the Offer's link at the Store, or the
   * Store's Offers page for a group Offer.
   */
  routes.get('/offers/this-week', (c) => {
    const words = normaliseForSearch(c.req.query('q') ?? '').split(' ').filter(Boolean);
    const running = runningFolder(deps.db, deps.clock.now());
    const stores = allStores(deps.db).flatMap((store) => {
      const offers = running
        .filter((offer) => offer.store === store.code)
        .filter((offer) => {
          const listing = offer.listingId === null ? undefined : findListingById(deps.db, offer.listingId);
          const text = normaliseForSearch(`${offer.name} ${listing?.name ?? ''}`);
          return words.every((word) => text.includes(word));
        })
        .map(({ store: _store, ...offer }) => ({
          ...offer,
          url: offer.url ?? OFFERS_PAGE[store.code],
          inCatalogue: offer.listingId !== null,
        }));
      return offers.length ? [{ store: { code: store.code, name: store.name, url: OFFERS_PAGE[store.code] }, offers }] : [];
    });
    return c.json({ stores });
  });

  return routes;
}
