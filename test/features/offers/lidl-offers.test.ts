// Seam 1, with the real Lidl Connector over the recorded offers page. The Baseline catalogue
// entries are real Lidl ones (Checkjebon, 2026-12-08), under Lidl's article numbers.
import { describe, expect, it } from 'vitest';
import type { Connector } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { fakeLidl } from '../../support/fake-lidl.ts';
import { createTestApp } from '../../support/test-app.ts';

const kiwi = aListing({ store: 'lidl', storeListingId: '80954', name: 'Kiwi gold schaal', priceCents: 299, sizeText: '750 g' });
const tripel = aListing({ store: 'lidl', storeListingId: '6604966', name: 'Tripel', priceCents: 599, sizeText: '0.3 L' });
const braadworsten = aListing({ store: 'lidl', storeListingId: '2847', name: 'Braadworsten', priceCents: 316, sizeText: '400 g' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(connector: Connector): Promise<Api> {
  const api = createTestApp({ now: '2026-12-09T07:30:00Z', listings: [kiwi, tripel, braadworsten], connectors: [connector] });
  await api.post('/api/catalogue/import');
  for (const query of ['kiwi gold', 'tripel', 'braadworsten']) {
    const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
    await api.post('/api/list/items', { listingId: found.id });
  }
  return api;
}

const search = async (api: Api, query: string) => (await api.get(`/api/search?q=${query}`)).body.results[0];

describe('Lidl Offers', () => {
  it('shows a Lidl Plus price in Validation, tagged with the card', async () => {
    const api = await aShopper(fakeLidl().connector);

    const fetched = await api.post('/api/offers/fetch');
    const trip = await api.post('/api/trips');

    expect(fetched.body.connectors).toEqual([{ store: 'lidl', ok: true, listings: 2, offers: 2 }]);
    expect(trip.body.items[0].best).toMatchObject({
      store: { code: 'lidl' },
      name: 'Kiwi gold schaal',
      priceCents: 599,
      effectivePriceCents: 449,
      offer: { description: '-25%', loyaltyCard: 'lidl_plus', validUntil: '2026-12-13' },
    });
  });

  it('fetches Lidl prices live on Validation, with one request for the whole List', async () => {
    const { connector, sent } = fakeLidl();
    const api = await aShopper(connector);

    const trip = await api.post('/api/trips');

    expect(trip.body.items[0].best).toMatchObject({ effectivePriceCents: 449, offer: { loyaltyCard: 'lidl_plus' } });
    expect(sent).toHaveLength(1);
  });

  it("keeps the catalogue's name, and takes Lidl's own Pack size", async () => {
    const api = await aShopper(fakeLidl().connector);

    await api.post('/api/offers/fetch');

    expect(await search(api, 'tripel')).toMatchObject({ name: 'Tripel', sizeText: '6 x 300 ml', priceCents: 659 });
  });

  it('guesses no Offer for a Listing whose article number is not on the page, whatever its name', async () => {
    const api = await aShopper(fakeLidl().connector);

    await api.post('/api/offers/fetch');
    const trip = await api.post('/api/trips');

    expect(trip.body.items[2].best).toMatchObject({ name: 'Braadworsten', priceCents: 316, effectivePriceCents: 316, offer: null });
    expect((await api.get('/api/offers')).body.offers.map((o: { name: string }) => o.name)).not.toContain('Braadworsten');
  });

  it("keeps a known size when Lidl's card has none", async () => {
    const sizeless = { ...kiwi, name: 'Kiwi gold', sizeText: '', priceCents: 599, keepsCatalogueDetails: true };
    const api = await aShopper(new FakeConnector('lidl', [sizeless]));

    await api.post('/api/offers/fetch');

    expect(await search(api, 'kiwi')).toMatchObject({ name: 'Kiwi gold schaal', sizeText: '750 g', priceCents: 599 });
  });
});
