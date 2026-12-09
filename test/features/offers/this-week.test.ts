// Seam 1: This week's Offers (the Offers tab) through the API: the folder Offers of every Store,
// by Store, searchable by name, marked with whether the catalogue has the Product.
import { describe, expect, it } from 'vitest';
import { aFolderOffer, aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';
import { STORE_CODES, STORE_OFFERS_PAGE } from '../../../src/stores.ts';

const witlof = aListing({ store: 'ah', storeListingId: 'wi238834', name: 'Hollandse witlof', priceCents: 229, sizeText: '4 stuks' });
const witlofVoor = aFolderOffer({ storeListingId: 'wi238834', name: 'AH Witlof 4 stuks', description: 'voor 1.49' });
const kaki = aFolderOffer({ storeListingId: 'wi197314', name: 'AH Kaki fruit', description: '2+2 gratis' });
const roomboter = aFolderOffer({ name: 'Alle AH Roomboter 250 gram', mechanism: null, description: '2e halve prijs' });
const dirkMelk = aFolderOffer({ store: 'dirk', storeListingId: '77', name: 'Dirk Halfvolle melk', description: '2 voor 2.00' });

type Week = { stores: Array<{ store: { code: string; name: string; url: string }; offers: Array<Record<string, unknown>> }> };

async function aWeek(folders: FakeConnector[] = [new FakeConnector('ah').serveFolder([witlofVoor, kaki, roomboter])]) {
  const api = createTestApp({ now: '2026-12-09T07:30:00Z', listings: [witlof], connectors: folders });
  await api.post('/api/catalogue/import');
  await api.post('/api/offers/fetch');
  return api;
}
const weekOf = async (api: Awaited<ReturnType<typeof aWeek>>, q = ''): Promise<Week> =>
  (await api.get(`/api/offers/this-week${q}`)).body;

describe("This week's Offers", () => {
  it('lists the folder Offers by Store, marking the ones not in the catalogue', async () => {
    const api = await aWeek();
    const [found] = (await api.get('/api/search?q=witlof')).body.results;

    const week = await weekOf(api);

    expect(week.stores).toHaveLength(1);
    expect(week.stores[0]!.store).toMatchObject({ code: 'ah', name: 'AH' });
    expect(week.stores[0]!.offers).toEqual([
      expect.objectContaining({ name: 'AH Witlof 4 stuks', listingId: found.id, inCatalogue: true, description: 'voor 1.49', validUntil: '2026-12-13' }),
      expect.objectContaining({ name: 'AH Kaki fruit', listingId: null, inCatalogue: false, url: 'https://example.test/ah/wi197314' }),
      expect.objectContaining({ name: 'Alle AH Roomboter 250 gram', listingId: null, inCatalogue: false }),
    ]);
  });

  it("gives a group Offer, which has no link of its own, its Store's link", async () => {
    const week = await weekOf(await aWeek());

    const group = week.stores[0]!.offers[2]!;
    expect(group.url).toMatch(/^https:\/\//);
  });

  it('groups by Store, in Store order, for any Store with a folder', async () => {
    const api = await aWeek([new FakeConnector('dirk').serveFolder([dirkMelk]), new FakeConnector('ah').serveFolder([kaki])]);

    const week = await weekOf(api);

    expect(week.stores.map((s) => s.store.code)).toEqual(['ah', 'dirk']);
    expect(week.stores[1]!.offers).toEqual([expect.objectContaining({ name: 'Dirk Halfvolle melk', inCatalogue: false })]);
  });

  it('is searched by name, ignoring case and accents, and drops Stores with no match', async () => {
    const api = await aWeek([new FakeConnector('dirk').serveFolder([dirkMelk]), new FakeConnector('ah').serveFolder([witlofVoor, kaki])]);

    const witlofOnly = await weekOf(api, '?q=WITLOF');
    const byListing = await weekOf(api, '?q=hollandse');
    const nothing = await weekOf(api, '?q=zzz');

    expect(witlofOnly.stores.map((s) => s.offers.map((o) => o.name))).toEqual([['AH Witlof 4 stuks']]);
    expect(byListing.stores.map((s) => s.offers.map((o) => o.name))).toEqual([['AH Witlof 4 stuks']]);
    expect(nothing.stores).toEqual([]);
  });

  it('does not show Offers past their last day', async () => {
    const api = await aWeek();
    api.clock.advanceDays(5);

    expect((await weekOf(api)).stores).toEqual([]);
  });

  it('lets "+ add to List" add the Product as a Picked Item', async () => {
    const api = await aWeek();
    const offer = (await weekOf(api)).stores[0]!.offers[0]!;

    await api.post('/api/list/items', { listingId: offer.listingId });

    const items = (await api.get('/api/list')).body.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ picked: true, product: { listingId: offer.listingId } });
  });
});

describe('the Stores\' Offers pages', () => {
  it('has a https link for every Store in scope', () => {
    for (const code of STORE_CODES) expect(STORE_OFFERS_PAGE[code]).toMatch(/^https:\/\/www\./);
  });
});
