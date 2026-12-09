import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Back to draft from a confirmed Trip (#56): allowed while nothing is ticked.

const pindakaas = (store: 'jumbo' | 'ah' | 'dirk', priceCents: number) =>
  aListing({ store, name: 'Calvé Pindakaas', sizeText: '350 g', priceCents });
const boter250 = aListing({ store: 'dirk', storeListingId: 'boter-250', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const boter500 = aListing({ store: 'dirk', storeListingId: 'boter-500', name: 'Campina Botergoud gezouten', priceCents: 568, sizeText: '500 g' });

type Api = ReturnType<typeof createTestApp>;

async function addToList(api: Api, query: string, quantity = 1): Promise<number> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  return (await api.post('/api/list/items', { listingId: found.id, quantity })).body.id;
}

async function pindakaasTrip(confirm = true) {
  const api = createTestApp({ listings: [pindakaas('jumbo', 299), pindakaas('ah', 319), pindakaas('dirk', 339)] });
  await api.post('/api/catalogue/import');
  await api.patch('/api/settings', { moveThresholdCents: 0 });
  const itemId = await addToList(api, 'pindakaas');
  const draft = (await api.post('/api/trips')).body;
  if (confirm) await api.post(`/api/trips/${draft.id}/confirm`);
  return { api, tripId: draft.id as number, itemId };
}

/** The 250 g butter on the List, validated: the 500 g pack is suggested as an Upsize. */
async function boterTrip() {
  const api = createTestApp({ listings: [boter250, boter500] });
  await api.post('/api/catalogue/import');
  const small = (await api.get('/api/search?q=botergoud')).body.results.find((r: { sizeText: string }) => r.sizeText === '250 g');
  const itemId = (await api.post('/api/list/items', { listingId: small.id })).body.id as number;
  const draft = (await api.post('/api/trips')).body;
  return { api, draft, itemId, suggestionId: draft.items[0].suggestions[0].id as string };
}

describe('Back to draft', () => {
  it('releases the frozen Store assignments and recomputes them from current prices', async () => {
    const { api, tripId } = await pindakaasTrip();
    api.baseline.listings = [pindakaas('jumbo', 349), pindakaas('ah', 319), pindakaas('dirk', 339)];
    await api.post('/api/catalogue/import');
    const frozen = (await api.get(`/api/trips/${tripId}`)).body;
    expect(frozen.storeLists.map((l: { store: { code: string } }) => l.store.code)).toEqual(['jumbo']);

    const res = await api.post(`/api/trips/${tripId}/back-to-draft`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: tripId, status: 'draft', confirmedAt: null, storeLists: [] });
    expect(res.body.items[0].best).toMatchObject({ store: { code: 'ah' }, priceCents: 319 });
  });

  it('can be confirmed again afterwards', async () => {
    const { api, tripId } = await pindakaasTrip();
    await api.post(`/api/trips/${tripId}/back-to-draft`);

    const res = await api.post(`/api/trips/${tripId}/confirm`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('confirmed');
    expect(res.body.storeLists).toHaveLength(1);
  });

  it('keeps rejected options and excluded Stores', async () => {
    const { api, tripId, itemId } = await pindakaasTrip(false);
    const jumbo = (await api.get(`/api/trips/${tripId}`)).body.items[0].best.listingId;
    await api.post(`/api/trips/${tripId}/items/${itemId}/rejections`, { listingId: jumbo });
    await api.post(`/api/trips/${tripId}/excluded-stores`, { store: 'ah' });
    await api.post(`/api/trips/${tripId}/confirm`);

    const res = await api.post(`/api/trips/${tripId}/back-to-draft`);

    expect(res.body.rejectedOptions).toEqual([expect.objectContaining({ itemId, listingId: jumbo })]);
    expect(res.body.excludedStores).toEqual([expect.objectContaining({ code: 'ah' })]);
    expect(res.body.items[0].best.store.code).toBe('dirk');
  });

  it('keeps an accepted Suggestion', async () => {
    const { api, draft, itemId, suggestionId } = await boterTrip();
    await api.post(`/api/trips/${draft.id}/items/${itemId}/suggestions/${suggestionId}/accept`);
    await api.post(`/api/trips/${draft.id}/confirm`);

    const res = await api.post(`/api/trips/${draft.id}/back-to-draft`);

    expect(res.body.items[0].acceptedSuggestions).toEqual([suggestionId]);
    expect(res.body.items[0].best.packSize).toMatchObject({ amount: 500 });
  });

  it('keeps a rejected Suggestion', async () => {
    const { api, draft, itemId, suggestionId } = await boterTrip();
    await api.post(`/api/trips/${draft.id}/items/${itemId}/suggestions/${suggestionId}/reject`);
    await api.post(`/api/trips/${draft.id}/confirm`);

    const res = await api.post(`/api/trips/${draft.id}/back-to-draft`);

    expect(res.body.items[0].suggestions).toEqual([]);
  });

  it('is refused with 409 while any Item is ticked, and works after unticking', async () => {
    const { api, tripId, itemId } = await pindakaasTrip();
    await api.patch(`/api/trips/${tripId}/items/${itemId}`, { ticked: true });

    const refused = await api.post(`/api/trips/${tripId}/back-to-draft`);

    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/untick/i);
    expect((await api.get(`/api/trips/${tripId}`)).body.status).toBe('confirmed');
    await api.patch(`/api/trips/${tripId}/items/${itemId}`, { ticked: false });
    expect((await api.post(`/api/trips/${tripId}/back-to-draft`)).status).toBe(200);
  });

  it('is refused for a draft Trip and for a closed Trip', async () => {
    const draft = await pindakaasTrip(false);
    expect((await draft.api.post(`/api/trips/${draft.tripId}/back-to-draft`)).status).toBe(409);

    const closed = await pindakaasTrip();
    await closed.api.post(`/api/trips/${closed.tripId}/close`);
    expect((await closed.api.post(`/api/trips/${closed.tripId}/back-to-draft`)).status).toBe(409);
    expect((await closed.api.get(`/api/trips/${closed.tripId}`)).body.status).toBe('closed');
  });
});
