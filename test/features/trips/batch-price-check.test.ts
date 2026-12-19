import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

/** Five goods only Jumbo sells, each at €1,00 in the Catalogue refreshed on 8 December. */
const goods: SourceListing[] = ['Appels', 'Bananen', 'Citroenen', 'Druiven', 'Eieren'].map((name, i) =>
  aListing({ store: 'jumbo', storeListingId: `${i + 1}PAK`, name, priceCents: 100 }),
);

/** The same goods as Jumbo's server answers today: every price down to €0,80. */
const today = goods.map((listing) => ({ ...listing, priceCents: 80 }));

type Api = ReturnType<typeof createTestApp>;

/** A shopper with the five goods Picked on the List, in order. */
async function aShopperWithFiveItems(jumbo: FakeConnector): Promise<Api> {
  const api = createTestApp({ listings: goods, connectors: [jumbo] });
  await api.refreshCatalogue();
  for (const listing of goods) {
    const [found] = (await api.get(`/api/search?q=${listing.name}`)).body.results;
    await api.post('/api/list/items', { listingId: found.id });
  }
  return api;
}

/** Each Item's price on the validated Trip, by name. */
function pricesOf(trip: { items: { name: string; best: { priceCents: number } }[] }): Record<string, number> {
  return Object.fromEntries(trip.items.map((item) => [item.name, item.best.priceCents]));
}

describe('A Price check in batches', () => {
  it("asks a Store for its Listings in batches of the Connector's size, in the order given", async () => {
    const jumbo = new FakeConnector('jumbo', today).inBatchesOf(2);
    const api = await aShopperWithFiveItems(jumbo);

    const res = await api.post('/api/trips');

    expect(jumbo.requestedRefs.map((batch) => batch.map((ref) => ref.storeListingId))).toEqual([
      ['1PAK', '2PAK'],
      ['3PAK', '4PAK'],
      ['5PAK'],
    ]);
    expect(Object.values(pricesOf(res.body))).toEqual([80, 80, 80, 80, 80]);
  });

  it('keeps the batches a Store answered in time, and the rest keep their last known prices', async () => {
    const jumbo = new FakeConnector('jumbo', today).inBatchesOf(2);
    const api = await aShopperWithFiveItems(jumbo);
    jumbo.stallingAfter(2, api.clock);

    const res = await api.post('/api/trips');

    expect(pricesOf(res.body)).toEqual({ Appels: 80, Bananen: 80, Citroenen: 80, Druiven: 80, Eieren: 100 });
    expect(res.body.brokenConnectors).toEqual([]);
  });

  it('marks a Store "Connector broken" when not one batch answered in time', async () => {
    const jumbo = new FakeConnector('jumbo', today).inBatchesOf(2);
    const api = await aShopperWithFiveItems(jumbo);
    jumbo.stallingAfter(0, api.clock);

    const res = await api.post('/api/trips');

    expect(Object.values(pricesOf(res.body))).toEqual([100, 100, 100, 100, 100]);
    expect(res.body.brokenConnectors).toEqual([
      expect.objectContaining({ store: { code: 'jumbo', name: 'Jumbo' }, error: 'No answer within 10 s' }),
    ]);
  });

  it('marks a Store "Connector broken" on an error, keeping the batches it answered before', async () => {
    const jumbo = new FakeConnector('jumbo', today).inBatchesOf(2).failingAfter(1, new Error('Jumbo: HTTP 403'));
    const api = await aShopperWithFiveItems(jumbo);

    const res = await api.post('/api/trips');

    expect(pricesOf(res.body)).toMatchObject({ Appels: 80, Bananen: 80, Citroenen: 100 });
    expect(res.body.brokenConnectors).toEqual([
      expect.objectContaining({ store: { code: 'jumbo', name: 'Jumbo' }, error: 'Jumbo: HTTP 403' }),
    ]);
  });
});

// A Store that answers one Listing per request (Vomar) does not get through a List in time (#72,
// story 8): which Listings it gets to is the order they are asked in.
describe('Which Listings a Price check asks about first', () => {
  const asked = (jumbo: FakeConnector) => jumbo.requestedRefs.map((batch) => batch[0]!.storeListingId);

  it('asks first about those checked longest ago, so that each gets its turn', async () => {
    const jumbo = new FakeConnector('jumbo', today).inBatchesOf(1);
    const api = await aShopperWithFiveItems(jumbo);
    // Two answers fit in Validation's 10 s.
    jumbo.takingSecondsPerBatch(4, api.clock);
    const { id } = (await api.post('/api/trips')).body;
    api.clock.advanceDays(1);
    jumbo.requestedRefs.length = 0;

    await api.post(`/api/trips/${id}/price-check`);

    expect(asked(jumbo)).toEqual(['3PAK', '4PAK', '5PAK']);
  });

  it("asks about the Items' own Listings before other Pack sizes checked longer ago", async () => {
    const appels = (storeListingId: string, sizeText: string) =>
      aListing({ store: 'jumbo', storeListingId, name: 'Appels Elstar', priceCents: 100, sizeText });
    const range = [appels('1PAK', '1 kg'), appels('2PAK', '2 kg')];
    const jumbo = new FakeConnector('jumbo', range).inBatchesOf(1);
    const api = createTestApp({ listings: range, connectors: [jumbo] });
    await api.refreshCatalogue();
    const found = (await api.get('/api/search?q=appels')).body.results;
    await api.post('/api/list/items', { listingId: found.find((l: { storeListingId: string }) => l.storeListingId === '1PAK').id });
    jumbo.takingSecondsPerBatch(6, api.clock); // one answer in time
    const { id } = (await api.post('/api/trips')).body;
    api.clock.advanceDays(1);
    jumbo.requestedRefs.length = 0;

    await api.post(`/api/trips/${id}/price-check`);

    expect(asked(jumbo)[0]).toBe('1PAK');
  });
});
