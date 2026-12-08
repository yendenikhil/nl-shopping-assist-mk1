import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

/** A fresh app with the catalogue imported. */
async function aShopper(listings: SourceListing[] = [boter, melk]): Promise<Api> {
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

    expect(res.body.notMatched).toEqual([{ itemId: boterId, name: 'Campina Botergoud gezouten', quantity: 2 }]);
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
});
