// Seam 2: the Jumbo Connector's parser. Recorded real Jumbo website GraphQL responses in, Listings and Offers out. No network.
import { describe, expect, it } from 'vitest';
import { JumboError, parseJumboProducts } from '../../src/price-sources/jumbo/jumbo-parser.ts';
import { readRecording } from '../support/recordings.ts';

const search = parseJumboProducts(readRecording('jumbo-search.json'));
const offerFor = (id: string) => search.offers.find((o) => o.listing.storeListingId === id);

describe('Jumbo parser: Listings', () => {
  it('reads a product as a Listing at its regular shelf price, with the Baseline catalogue id', () => {
    expect(search.listings.find((l) => l.storeListingId === '498518PAK')).toEqual({
      store: 'jumbo',
      storeListingId: '498518PAK',
      name: 'Jumbo Verse Halfvolle Melk 1 L',
      priceCents: 129,
      sizeText: '1 L',
      url: 'https://www.jumbo.com/producten/jumbo-verse-halfvolle-melk-1-l-498518PAK',
    });
  });

  it('leaves the size empty when Jumbo gives none (it is in the name)', () => {
    expect(search.listings.find((l) => l.storeListingId === '698702PAK')).toMatchObject({
      name: 'Campina Halfvolle Melk 1L Pak',
      sizeText: '',
    });
  });

  it('keeps the regular price on a Listing that is on Offer', () => {
    expect(search.listings.find((l) => l.storeListingId === '668551POT')!.priceCents).toBe(249);
  });

  it('reads a product lookup by sku, leaving out one Jumbo does not know', () => {
    const lookup = JSON.parse(readRecording('jumbo-products.json'));
    lookup.data.p2 = null;
    const { listings, offers } = parseJumboProducts(JSON.stringify(lookup));
    expect(listings.map((l) => l.storeListingId)).toEqual(['526937PAK', '698702PAK']);
    expect(offers.map((o) => o.listing.storeListingId)).toEqual(['526937PAK']);
  });

  it('fails on a GraphQL error', () => {
    expect(() => parseJumboProducts(readRecording('jumbo-graphql-error.json'))).toThrow(JumboError);
  });
});

describe('Jumbo parser: Offers map onto the four mechanisms', () => {
  it('"25% korting" is a straight price, taken from promoPrice (the price of one item)', () => {
    expect(offerFor('668551POT')).toEqual({
      listing: { store: 'jumbo', storeListingId: '668551POT' },
      mechanism: { kind: 'straight_price', priceCents: 186 },
      description: '25% korting',
      validFrom: '2026-12-09',
      validUntil: '2026-12-13',
      loyaltyCard: null,
    });
  });

  it('"1+1 gratis" is buy 1, get 1 free', () => {
    expect(offerFor('739541DS')).toMatchObject({
      mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 },
      description: '1+1 gratis',
      validFrom: '2026-12-02',
      validUntil: '2026-12-13',
    });
  });

  it('"2 voor 2,99" is two items for 299 cents', () => {
    expect(offerFor('526937PAK')).toMatchObject({
      mechanism: { kind: 'n_for_price', count: 2, priceCents: 299 },
      description: '2 voor 2,99',
    });
  });

  it('"2e halve prijs" is every 2nd item 50% off', () => {
    const recording = JSON.parse(readRecording('jumbo-products.json'));
    recording.data.p0.promotions[0].tags = [{ text: '2e halve prijs' }];
    const { offers } = parseJumboProducts(JSON.stringify(recording));
    expect(offers[0]!.mechanism).toEqual({ kind: 'nth_item_percent_off', nth: 2, percentOff: 50 });
  });

  it('"voor 1,49" on a 1,99 product is a straight price of 149 cents', () => {
    const recording = JSON.parse(readRecording('jumbo-products.json'));
    recording.data.p0.promotions[0].tags = [{ text: 'voor 1,49' }];
    const { offers } = parseJumboProducts(JSON.stringify(recording));
    expect(offers[0]!.mechanism).toEqual({ kind: 'straight_price', priceCents: 149 });
  });

  it('is no Offer when a "voor" price is not below the shelf price: it could only make a wrong price', () => {
    const recording = JSON.parse(readRecording('jumbo-products.json'));
    recording.data.p0.promotions[0].tags = [{ text: 'voor 2,49' }];
    const { offers } = parseJumboProducts(JSON.stringify(recording));
    expect(offers).toEqual([]);
  });

  it('is no Offer for promotions that do not change the price: delivery deals, and the online-only ones', () => {
    expect(offerFor('216438STK')).toBeUndefined(); // "Gratis bezorging" "Vanaf € 12,00"
    expect(offerFor('154530ZK')).toBeUndefined(); // "€ 3,00 bezorgkorting" "Bij elke 2 stuks"
    expect(offerFor('74004DSL')).toBeUndefined(); // "10% korting" "Alleen online"
    expect(offerFor('498518PAK')).toBeUndefined(); // no promotion
    expect(search.listings.map((l) => l.storeListingId)).toContain('74004DSL');
  });

  it('reads the Dutch month names of a promotion into ISO days', () => {
    const recording = JSON.parse(readRecording('jumbo-products.json'));
    recording.data.p0.promotions[0].start = { date: 7, month: 'maart', year: 2027 };
    recording.data.p0.promotions[0].end = { date: 31, month: 'oktober', year: 2027 };
    const { offers } = parseJumboProducts(JSON.stringify(recording));
    expect([offers[0]!.validFrom, offers[0]!.validUntil]).toEqual(['2027-03-07', '2027-10-31']);
  });
});
