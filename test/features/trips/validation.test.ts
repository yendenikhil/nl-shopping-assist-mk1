import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

/** A fresh app with the catalogue imported. */
const hagel = aListing({ store: 'ah', name: 'De Ruijter Hagelslag puur', priceCents: 289, sizeText: '390 g' });

async function aShopper(listings: SourceListing[] = [boter, melk, hagel]): Promise<Api> {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

/** Puts the first search hit on the List, the way a shopper does. */
async function addToList(api: Api, query: string, quantity = 1): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  const added = await api.post('/api/list/items', { listingId: first.id, quantity });
  return added.body.id;
}

describe('Validation', () => {
  it("creates a draft Trip showing each Item's best option", async () => {
    const api = await aShopper();
    const itemId = await addToList(api, 'botergoud', 3);

    const res = await api.post('/api/trips');

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'draft', createdAt: '2026-12-08T09:00:00.000Z', notMatched: [] });
    expect(res.body.items).toEqual([
      expect.objectContaining({
        itemId,
        name: 'Campina Botergoud gezouten',
        quantity: 3,
        best: expect.objectContaining({
          store: { code: 'dirk', name: 'Dirk' },
          name: 'Campina Botergoud gezouten',
          packSize: expect.objectContaining({ amount: 250, unit: 'g' }),
          unitPrice: { cents: 1420, per: 'kg' },
          priceCents: 355,
          effectivePriceCents: 1065,
        }),
      }),
    ]);
  });

  it('can be shown again', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const created = await api.post('/api/trips');

    const shown = await api.get(`/api/trips/${created.body.id}`);
    expect(shown.status).toBe(200);
    expect(shown.body).toEqual(created.body);
  });

  it('needs something on the List', async () => {
    const api = await aShopper();
    const res = await api.post('/api/trips');
    expect(res.status).toBe(409);
  });

  it('puts an Item no Store sells any more in "not matched", asking for a substitute', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud', 2);
    await addToList(api, 'halfvolle');

    api.clock.advanceDays(1);
    api.baseline.listings = [melk];
    await api.post('/api/catalogue/import');
    const res = await api.post('/api/trips');

    expect(res.body.notMatched).toEqual([{ itemId: boterId, name: 'Campina Botergoud gezouten', quantity: 2, reason: 'no_listing', soldAt: [] }]);
    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual(['Campina Halfvolle melk']);
  });

  it('still validates on the last known prices when the price sources are unreachable', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    api.baseline.failWith = new Error('connection refused');

    const res = await api.post('/api/trips');
    expect(res.status).toBe(201);
    expect(res.body.items[0].best).toMatchObject({ priceCents: 355 });
  });

  it('adds to an earlier draft when the List is validated again, it does not replace it', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const first = await api.post('/api/trips');
    await addToList(api, 'halfvolle');
    const second = await api.post('/api/trips');

    expect(second.body.id).toBe(first.body.id);
    expect(second.body.items).toHaveLength(2);
  });
});

describe('Validation of Store brand items and fallback Products', () => {
  const ahMelk = aListing({ store: 'ah', name: 'AH Biologisch Halfvolle melk', priceCents: 135, sizeText: '1 l' });
  const boterLiter = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', storeListingId: 'boter-500', priceCents: 649, sizeText: '500 g' });

  it('sends a Store brand item straight to its own Store', async () => {
    const api = await aShopper([boter, ahMelk]);
    const itemId = await addToList(api, 'ah biologisch', 2);

    const res = await api.post('/api/trips');

    expect(res.body.items).toEqual([
      expect.objectContaining({
        itemId,
        name: 'AH Biologisch Halfvolle melk',
        reason: 'store_brand',
        best: expect.objectContaining({ store: { code: 'ah', name: 'AH' }, effectivePriceCents: 270 }),
      }),
    ]);

    const confirmed = await api.post(`/api/trips/${res.body.id}/confirm`);
    expect(confirmed.body.storeLists).toEqual([
      expect.objectContaining({ store: { code: 'ah', name: 'AH' }, items: [expect.objectContaining({ itemId })] }),
    ]);
    expect(confirmed.body.items[0].reason).toBe('store_brand');
  });

  it('puts a Store brand item its Store no longer sells in "not matched"', async () => {
    const api = await aShopper([boter, ahMelk]);
    const itemId = await addToList(api, 'ah biologisch');
    api.clock.advanceDays(1);
    api.baseline.listings = [boter];
    await api.post('/api/catalogue/import');

    const res = await api.post('/api/trips');
    expect(res.body.notMatched).toEqual([expect.objectContaining({ itemId })]);
  });

  it('uses the fallback Product when no Store sells the chosen Product', async () => {
    const api = await aShopper([boter, boterLiter]);
    const itemId = await addToList(api, 'botergoud', 2);
    const fallbackId = (await api.get('/api/search?q=botergoud')).body.results.find(
      (r: { store: { code: string } }) => r.store.code === 'ah',
    ).id;
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId });

    const withChosen = await api.post('/api/trips');
    expect(withChosen.body.items[0].best).toMatchObject({ product: 'chosen', store: { code: 'dirk', name: 'Dirk' } });

    api.clock.advanceDays(1);
    api.baseline.listings = [boterLiter];
    await api.post('/api/catalogue/import');
    const res = await api.get('/api/trips/latest'); // the open draft follows the catalogue

    expect(res.body.notMatched).toEqual([]);
    expect(res.body.items).toEqual([
      expect.objectContaining({
        itemId,
        name: 'Campina Botergoud gezouten',
        best: expect.objectContaining({ listingId: fallbackId, product: 'fallback', priceCents: 649, effectivePriceCents: 1298 }),
      }),
    ]);
  });

  it('puts an Item in "not matched" only when neither its Product nor its fallback is sold', async () => {
    const api = await aShopper([boter, boterLiter, melk]);
    const itemId = await addToList(api, 'botergoud');
    const fallbackId = (await api.get('/api/search?q=botergoud')).body.results.find(
      (r: { store: { code: string } }) => r.store.code === 'ah',
    ).id;
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId });

    api.clock.advanceDays(1);
    api.baseline.listings = [melk];
    await api.post('/api/catalogue/import');
    const res = await api.post('/api/trips');

    expect(res.body.notMatched).toEqual([{ itemId, name: 'Campina Botergoud gezouten', quantity: 1, reason: 'no_listing', soldAt: [] }]);
  });
});

describe('Validation across Stores', () => {
  it("ranks an Item's options by Effective price and assigns it to the cheapest Store", async () => {
    const boterAtAh = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', priceCents: 329, sizeText: '250 g' });
    const boterAtJumbo = aListing({ store: 'jumbo', name: 'Campina Botergoud gezouten', priceCents: 399, sizeText: '250 g' });
    const api = await aShopper([boter, boterAtAh, boterAtJumbo]);
    const itemId = await addToList(api, 'botergoud', 2);

    const res = await api.post('/api/trips');

    expect(res.body.notMatched).toEqual([]);
    expect(res.body.items).toHaveLength(1);
    const [item] = res.body.items;
    expect(item).toMatchObject({ itemId, reason: 'cheapest', best: { store: { code: 'ah' }, effectivePriceCents: 658 } });
    expect(item.options.map((o: { store: { code: string }; effectivePriceCents: number }) => [o.store.code, o.effectivePriceCents])).toEqual([
      ['ah', 658],
      ['dirk', 710],
      ['jumbo', 798],
    ]);
  });
});

describe('One live Trip at a time', () => {
  it('adds to the open draft and to the open confirmed Trip, never asking and never starting a second one', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const draft = (await api.post('/api/trips')).body;
    await addToList(api, 'halfvolle');
    const added = await api.post('/api/trips');
    expect(added.body.id).toBe(draft.id);

    await api.post(`/api/trips/${draft.id}/confirm`);
    await addToList(api, 'hagelslag');
    const confirmed = await api.post('/api/trips');
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).not.toHaveProperty('choice');
    expect(confirmed.body).toMatchObject({ id: draft.id, status: 'confirmed' });
    expect(confirmed.body.storeLists.flatMap((l: { items: unknown[] }) => l.items)).toHaveLength(3);
    expect((await api.get('/api/trips/latest')).body).toMatchObject({ id: draft.id, status: 'confirmed' });

    await api.post(`/api/trips/${draft.id}/close`);
    await addToList(api, 'botergoud');
    const next = await api.post('/api/trips');
    expect(next.status).toBe(201);
    expect(next.body.id).not.toBe(draft.id);
  });
});

describe('Confirming a Trip', () => {
  const kaas = aListing({ store: 'dirk', name: 'Old Amsterdam plakken', priceCents: 429, sizeText: '150 g' });

  it('produces one Store list per Store', async () => {
    const api = await aShopper([boter, melk, kaas]);
    const boterId = await addToList(api, 'botergoud', 2);
    const melkId = await addToList(api, 'halfvolle', 3);
    const kaasId = await addToList(api, 'old amsterdam');
    const draft = await api.post('/api/trips');
    expect(draft.body.storeLists).toEqual([]);

    api.clock.set('2026-12-08T09:05:00Z');
    const res = await api.post(`/api/trips/${draft.body.id}/confirm`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'confirmed', confirmedAt: '2026-12-08T09:05:00.000Z', totalCents: 1586 });
    expect(res.body.storeLists).toEqual([
      {
        store: { code: 'ah', name: 'AH' },
        items: [
          expect.objectContaining({
            itemId: melkId,
            name: 'Campina Halfvolle melk',
            quantity: 3,
            option: expect.objectContaining({ priceCents: 149, effectivePriceCents: 447 }),
          }),
        ],
        totalCents: 447,
      },
      {
        store: { code: 'dirk', name: 'Dirk' },
        items: [
          expect.objectContaining({ itemId: boterId, quantity: 2, option: expect.objectContaining({ effectivePriceCents: 710 }) }),
          expect.objectContaining({ itemId: kaasId, quantity: 1, option: expect.objectContaining({ effectivePriceCents: 429 }) }),
        ],
        totalCents: 1139,
      },
    ]);
  });

  it('keeps its Store lists at the prices confirmed, whatever the catalogue does next', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);

    api.clock.advanceDays(1);
    api.baseline.listings = [{ ...boter, priceCents: 399 }];
    await api.post('/api/catalogue/import');

    const shown = await api.get(`/api/trips/${draft.body.id}`);
    expect(shown.body.storeLists[0].items[0].option).toMatchObject({ priceCents: 355, effectivePriceCents: 355 });
  });

  it('leaves not matched Items off every Store list', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    await addToList(api, 'halfvolle');
    api.clock.advanceDays(1);
    api.baseline.listings = [melk];
    await api.post('/api/catalogue/import');
    const draft = await api.post('/api/trips');

    const res = await api.post(`/api/trips/${draft.body.id}/confirm`);

    expect(res.body.storeLists.map((l: { store: { code: string } }) => l.store.code)).toEqual(['ah']);
    expect(res.body.notMatched).toEqual([expect.objectContaining({ itemId: boterId })]);
  });

  it('can only be done once', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);

    expect((await api.post(`/api/trips/${draft.body.id}/confirm`)).status).toBe(409);
    expect((await api.post('/api/trips/999/confirm')).status).toBe(404);
  });

  it('is kept when the List is validated again', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const confirmed = await api.post('/api/trips');
    await api.post(`/api/trips/${confirmed.body.id}/confirm`);
    await addToList(api, 'halfvolle');
    const again = await api.post('/api/trips');

    expect(again.body).toMatchObject({ id: confirmed.body.id, status: 'confirmed' });
    expect((await api.get(`/api/trips/${confirmed.body.id}`)).body.status).toBe('confirmed');
  });

  it('is the latest Trip until the List is validated again after closing it', async () => {
    const api = await aShopper();
    expect((await api.get('/api/trips/latest')).status).toBe(404);

    await addToList(api, 'botergoud');
    const confirmed = await api.post('/api/trips');
    await api.post(`/api/trips/${confirmed.body.id}/confirm`);
    expect((await api.get('/api/trips/latest')).body).toMatchObject({ id: confirmed.body.id, status: 'confirmed' });

    // A confirmed Trip stays the live one until it is closed; then a new Validation makes the latest.
    await api.post(`/api/trips/${confirmed.body.id}/close`);
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    expect((await api.get('/api/trips/latest')).body).toMatchObject({ id: draft.body.id, status: 'draft' });
  });
});
