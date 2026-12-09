// Seam 2: the AH Connector's parser. Recorded real AH mobile API responses in, Listings and Offers out. No network.
import { describe, expect, it } from 'vitest';
import { parseAhProducts } from '../../src/price-sources/ah/ah-parser.ts';
import { readRecording } from '../support/recordings.ts';

const byIds = parseAhProducts(readRecording('ah-products-by-ids.json'));
const offerFor = (parsed: ReturnType<typeof parseAhProducts>, storeListingId: string) =>
  parsed.offers.find((o) => o.listing.storeListingId === storeListingId);

describe('AH parser: Listings', () => {
  it('reads a product as a Listing at its regular shelf price (priceBeforeBonus), even while on Bonus', () => {
    expect(byIds.listings.find((l) => l.storeListingId === 'wi3834')).toEqual({
      store: 'ah',
      storeListingId: 'wi3834',
      name: 'Blue Band Voor koken, bakken en braden',
      priceCents: 199,
      sizeText: '250 g',
      url: 'https://www.ah.nl/producten/product/wi3834',
    });
  });

  it('uses the same storeListingId as the Baseline catalogue (wi + webshopId), in input order', () => {
    expect(byIds.listings.map((l) => l.storeListingId)).toEqual([
      'wi3834',
      'wi127487',
      'wi142577',
      'wi238834',
      'wi159871',
    ]);
  });

  it('leaves out sponsored products from a search when asked to', () => {
    const recording = readRecording('ah-search-n-voor-x.json');
    const all = parseAhProducts(recording).listings.map((l) => l.storeListingId);
    const organic = parseAhProducts(recording, { skipSponsored: true }).listings.map((l) => l.storeListingId);
    expect(all).toContain('wi624534');
    expect(organic).not.toContain('wi624534');
    expect(organic).toContain('wi384175');
  });
});

describe('AH parser: Offers', () => {
  it('normalises "1 + 1 gratis" to N+M free, with its Bonus week and the Bonuskaart tag', () => {
    expect(offerFor(byIds, 'wi3834')).toEqual({
      listing: { store: 'ah', storeListingId: 'wi3834' },
      mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 },
      description: '1+1 gratis',
      validFrom: '2026-12-07',
      validUntil: '2026-12-13',
      loyaltyCard: 'bonuskaart',
    });
  });

  it('normalises "2e halve prijs" (currentPrice is null) to the 2nd item at 50% off', () => {
    expect(offerFor(byIds, 'wi127487')).toMatchObject({
      mechanism: { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 },
      description: '2e halve prijs',
    });
  });

  it('normalises a percentage discount to a straight price, taken from currentPrice', () => {
    expect(offerFor(byIds, 'wi142577')).toMatchObject({
      mechanism: { kind: 'straight_price', priceCents: 224 },
      description: '25% korting',
    });
  });

  it('normalises "voor 1.49" to a straight price', () => {
    expect(offerFor(byIds, 'wi238834')).toMatchObject({
      mechanism: { kind: 'straight_price', priceCents: 149 },
      description: 'voor 1.49',
    });
  });

  it('normalises "2 voor 3.79" (currentPrice is null) to N for €X', () => {
    const parsed = parseAhProducts(readRecording('ah-search-n-voor-x.json'));
    expect(offerFor(parsed, 'wi384175')).toMatchObject({
      mechanism: { kind: 'n_for_price', count: 2, priceCents: 379 },
      description: '2 voor 3.79',
      validFrom: '2026-12-07',
      validUntil: '2026-12-13',
    });
  });

  it('normalises "€ korting" to a straight price below the shelf price', () => {
    // No recorded product carried DISCOUNT_AMOUNT this week, so the label (as AH sends it in its
    // Bonus pages) is put on a recorded product without a Bonus.
    const products = JSON.parse(readRecording('ah-products-by-ids.json')) as Array<Record<string, unknown>>;
    const campina = {
      ...products.find((p) => p.webshopId === 159871),
      promotionType: 'NATIONAL',
      bonusStartDate: '2026-12-07',
      bonusEndDate: '2026-12-13',
      discountLabels: [{ code: 'DISCOUNT_AMOUNT', defaultDescription: '€1.00 euro korting', amount: 1.0 }],
    };
    const parsed = parseAhProducts(JSON.stringify([campina]));
    expect(offerFor(parsed, 'wi159871')).toMatchObject({
      mechanism: { kind: 'straight_price', priceCents: 239 },
      description: '€1.00 euro korting',
    });
  });

  it('gives no Offer for a product without a Bonus', () => {
    expect(offerFor(byIds, 'wi159871')).toBeUndefined();
  });

  it('ignores online-only bundles and the permanent "volume voordeel" multipacks: they are not in-store Offers', () => {
    const halvePrijs = parseAhProducts(readRecording('ah-search-2e-halve-prijs.json'));
    expect(offerFor(halvePrijs, 'wi620021')).toBeUndefined(); // pakketkorting, AHONLINE
    const roomboter = parseAhProducts(readRecording('ah-search-roomboter.json'));
    expect(offerFor(roomboter, 'wi608394')).toBeUndefined(); // 10% volume voordeel until 2999-12-31
    expect(roomboter.offers).toEqual([]);
  });

  it('still lists the bundles as Listings at their regular price', () => {
    const halvePrijs = parseAhProducts(readRecording('ah-search-2e-halve-prijs.json'));
    expect(halvePrijs.listings.find((l) => l.storeListingId === 'wi620021')).toMatchObject({ priceCents: 678 });
  });
});
