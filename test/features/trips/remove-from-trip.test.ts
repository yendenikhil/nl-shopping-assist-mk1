import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Removing an Item from the Trip page (#42): it leaves the Trip and stays on the List, unpicked.

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Arla Halfvolle melk', priceCents: 149, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

async function aTrip(confirm: boolean) {
  const api: Api = createTestApp({ listings: [boter, melk] });
  await api.post('/api/catalogue/import');
  const add = async (q: string) => {
    const [found] = (await api.get(`/api/search?q=${q}`)).body.results;
    return (await api.post('/api/list/items', { listingId: found.id })).body.id as number;
  };
  const boterId = await add('botergoud');
  const melkId = await add('halfvolle');
  const draft = await api.post('/api/trips');
  if (confirm) await api.post(`/api/trips/${draft.body.id}/confirm`);
  return { api, tripId: draft.body.id as number, boterId, melkId };
}

const listIds = async (api: Api) => (await api.get('/api/list')).body.items.map((i: { id: number }) => i.id);

const pickedOf = async (api: Api, id: number) =>
  (await api.get('/api/list')).body.items.find((i: { id: number }) => i.id === id).picked;

describe('Removing an Item from the Trip', () => {
  it('takes it off a draft Trip but not the List', async () => {
    const { api, tripId, boterId, melkId } = await aTrip(false);

    const res = await api.delete(`/api/trips/${tripId}/items/${boterId}`);

    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { itemId: number }) => i.itemId)).toEqual([melkId]);
    expect(await listIds(api)).toEqual([boterId, melkId]);
    expect(await pickedOf(api, boterId)).toBe(false);
  });

  it('takes an unticked Item off a confirmed Trip\'s Store list', async () => {
    const { api, tripId, boterId, melkId } = await aTrip(true);

    const res = await api.delete(`/api/trips/${tripId}/items/${boterId}`);

    expect(res.status).toBe(200);
    expect(res.body.storeLists.flatMap((l: { items: Array<{ itemId: number }> }) => l.items.map((i) => i.itemId))).toEqual([melkId]);
    expect(await listIds(api)).toEqual([boterId, melkId]);
    expect(await pickedOf(api, boterId)).toBe(false);
  });

  it('refuses a ticked Item, an Item not on the Trip, and a closed Trip', async () => {
    const { api, tripId, boterId, melkId } = await aTrip(true);
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });

    expect((await api.delete(`/api/trips/${tripId}/items/${boterId}`)).status).toBe(409);
    expect((await api.delete(`/api/trips/${tripId}/items/9999`)).status).toBe(404);
    await api.post(`/api/trips/${tripId}/close`);
    expect((await api.delete(`/api/trips/${tripId}/items/${melkId}`)).status).toBe(409);
  });
});
