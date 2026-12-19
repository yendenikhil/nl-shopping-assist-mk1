import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });

/** Botergoud is imported and on the List. */
async function withBoterOnList() {
  const api = createTestApp({ listings: [boter] });
  await api.post('/api/catalogue/import');
  const [hit] = (await api.get('/api/search?q=botergoud')).body.results;
  await api.post('/api/list/items', { listingId: hit.id });
  return { api, listingId: hit.id as number };
}

describe('The one price a Store gave', () => {
  it('is the only price an option carries, with when it was last seen', async () => {
    const { api } = await withBoterOnList();

    const [option] = (await api.post('/api/trips')).body.items[0].options;

    expect(option).toMatchObject({ priceCents: 355, priceAt: '2026-12-08T09:00:00.000Z', stale: false });
    expect(option).not.toHaveProperty('prices');
    expect(option).not.toHaveProperty('handEntered');
  });

  it('cannot be typed in by the shopper', async () => {
    const { api, listingId } = await withBoterOnList();

    const res = await api.app.request('/api/hand-entered-prices', {
      method: 'POST',
      body: JSON.stringify({ listingId, store: 'vomar', priceCents: 319 }),
    });

    expect(res.status).toBe(404);
    expect((await api.post('/api/trips')).body.items[0].options).toHaveLength(1);
  });

  it.each([
    [13, false],
    [15, true],
  ])('%i days after it was last seen is stale: %s', async (days, stale) => {
    const { api } = await withBoterOnList();
    api.clock.advanceDays(days);

    const res = await api.post('/api/trips');

    expect(res.body.items[0].best).toMatchObject({ priceCents: 355, stale });
  });
});
