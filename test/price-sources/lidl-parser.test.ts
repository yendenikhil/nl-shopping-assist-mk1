// Seam 2: a recorded real Lidl weekly-offers page in, Listings and Offers out.
import { describe, expect, it } from 'vitest';
import { parseLidlOffersPage } from '../../src/price-sources/lidl/lidl-parser.ts';
import { readRecording } from '../support/recordings.ts';

const page = parseLidlOffersPage(readRecording('lidl-aanbiedingen.html'));

const listing = (id: string) => page.listings.find((l) => l.storeListingId === id);
const offers = (id: string) => page.offers.filter((o) => o.listing.storeListingId === id);

describe('Lidl offers page parser', () => {
  it("gives one Listing per product card, under Lidl's article number: the Baseline catalogue's id", () => {
    expect(page.listings.map((l) => l.storeListingId)).toEqual([
      '80954', '6615173', '6614966', '6608620', '34851', '6601945', '6604966',
    ]);
    expect(listing('80954')).toEqual({
      store: 'lidl',
      storeListingId: '80954',
      name: 'Kiwi gold',
      priceCents: 599,
      sizeText: '750 g',
      url: 'https://www.lidl.nl/p/kiwi-gold/p11492121',
      keepsCatalogueDetails: true,
    });
  });

  it('tags a Lidl Plus price with the Lidl Plus card, on top of the regular shelf price', () => {
    expect(offers('80954')).toEqual([
      {
        listing: { store: 'lidl', storeListingId: '80954' },
        mechanism: { kind: 'straight_price', priceCents: 449 },
        description: '-25%',
        // The price starts on the 3rd, but the card is in the shops from Monday the 7th.
        validFrom: '2026-12-07',
        validUntil: '2026-12-13',
        loyaltyCard: 'lidl_plus',
      },
    ]);
  });

  it('reads a discount for everyone: the struck-through price is the shelf price', () => {
    expect(listing('6615173')).toMatchObject({ name: 'Boerenbruin heel', priceCents: 139, sizeText: '800 g' });
    expect(offers('6615173')).toEqual([
      expect.objectContaining({
        mechanism: { kind: 'straight_price', priceCents: 119 },
        description: 'Actie',
        validFrom: '2026-12-07',
        validUntil: '2026-12-13',
        loyaltyCard: null,
      }),
    ]);
    expect(listing('6608620')).toMatchObject({ priceCents: 679, sizeText: '6 x 330 ml' });
    expect(offers('6608620')).toEqual([
      expect.objectContaining({ mechanism: { kind: 'straight_price', priceCents: 389 }, description: '-42%', validFrom: '2026-12-08' }),
    ]);
  });

  it('gives no Offer for a price of the week without a stated reduction', () => {
    expect(listing('6614966')).toMatchObject({ name: 'Gemengd gehakt', priceCents: 599, sizeText: '1 kilo' });
    expect(offers('6614966')).toEqual([]);
  });

  it('includes an announced Lidl Plus price with the day it starts', () => {
    expect(listing('34851')).toMatchObject({ priceCents: 499 });
    expect(offers('34851')).toEqual([
      expect.objectContaining({
        mechanism: { kind: 'straight_price', priceCents: 399 },
        validFrom: '2026-12-10',
        validUntil: '2026-12-13',
        loyaltyCard: 'lidl_plus',
      }),
    ]);
  });

  it('does not count a Lidl Plus Offer before the card is in the shops', () => {
    expect(offers('6604966')).toEqual([
      expect.objectContaining({ validFrom: '2026-12-10', mechanism: { kind: 'straight_price', priceCents: 449 } }),
    ]);
  });

  it('finds nothing on a page without product cards', () => {
    expect(parseLidlOffersPage('<html><body>Onderhoud</body></html>')).toEqual({ listings: [], offers: [] });
  });
});
