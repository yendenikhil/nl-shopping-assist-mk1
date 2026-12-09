// Seam 2: the Dirk Connector's parser. Recorded real Dirk GraphQL responses in, Listings and Offers out. No network.
import { describe, expect, it } from 'vitest';
import { parseDirkProducts } from '../../src/price-sources/dirk/dirk-parser.ts';
import { readRecording } from '../support/recordings.ts';

const prices = parseDirkProducts(readRecording('dirk-branch-prices.json'));
const offerFor = (storeListingId: string) => prices.offers.find((o) => o.listing.storeListingId === storeListingId);

describe('Dirk parser: Listings', () => {
  it('reads a product as a Listing at its regular shelf price (normalPrice), even while on Offer', () => {
    expect(prices.listings.find((l) => l.storeListingId === '59498')).toEqual({
      store: 'dirk',
      storeListingId: '59498',
      name: 'Hak Rode kool met stukjes appel',
      priceCents: 219,
      sizeText: '355 g',
      url: 'https://www.dirk.nl/boodschappen/x/x/x/59498',
    });
  });

  it('reads search results the same way, leaving out products not sold', () => {
    const { listings } = parseDirkProducts(readRecording('dirk-search.json'));
    expect(listings.find((l) => l.storeListingId === '93179')).toMatchObject({
      name: 'Zuivelmeester Roomboter gezouten',
      priceCents: 105,
      sizeText: '250 g',
    });
    expect(listings.map((l) => l.storeListingId)).not.toContain('102083'); // productAssortment: null
  });

  it('reads nothing from the answer to a branch number, which prices no product', () => {
    expect(parseDirkProducts(readRecording('dirk-products-branch-number.json'))).toEqual({ listings: [], offers: [] });
  });

  it('fails on a GraphQL error instead of reporting an empty Store', () => {
    expect(() => parseDirkProducts('{"errors":[{"message":"Unauthorized"}]}')).toThrow(/Unauthorized/);
    expect(() => parseDirkProducts('{"data":{}}')).toThrow(/no products/);
  });
});

describe('Dirk parser: Offers', () => {
  it('normalises an Offer price to a straight price, with the Offer week and no loyalty card', () => {
    expect(offerFor('59498')).toEqual({
      listing: { store: 'dirk', storeListingId: '59498' },
      mechanism: { kind: 'straight_price', priceCents: 89 },
      description: 'STUNTPRIJS voor 0.89',
      validFrom: '2026-12-02',
      validUntil: '2026-12-08',
      loyaltyCard: null,
    });
  });

  it('describes an Offer without a banner by its price, and takes the week from the Offer', () => {
    // This product's price window starts later (12-07) than the Offer itself.
    expect(offerFor('113449')).toMatchObject({ description: 'voor 0.99', validFrom: '2026-12-02' });
  });

  it('gives no Offer when offerPrice is 0', () => {
    expect(offerFor('93179')).toBeUndefined();
    expect(offerFor('2073')).toBeUndefined();
  });
});
