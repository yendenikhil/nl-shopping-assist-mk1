import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Picked (GLOSSARY): an Item's checkbox on the List. Validation takes only the Picked Items
// and unpicks them as it puts them on the Trip.

const catalogue = [
  aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'De Ruijter Hagelslag puur', priceCents: 289, sizeText: '390 g' }),
];

type Api = ReturnType<typeof createTestApp>;

async function aShopper(): Promise<Api> {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  return api;
}

async function addToList(api: Api, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  return (await api.post('/api/list/items', { listingId: first?.id })).body.id;
}

async function pickedOf(api: Api): Promise<Record<number, boolean>> {
  const { items } = (await api.get('/api/list')).body as { items: Array<{ id: number; picked: boolean }> };
  return Object.fromEntries(items.map((item) => [item.id, item.picked]));
}

describe('Picked', () => {
  it('a newly added Item is Picked', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    expect(await pickedOf(api)).toEqual({ [boter]: true });
  });

  it('an Item can be unpicked and picked again, and it survives a reload', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');

    const unpicked = await api.patch(`/api/list/items/${boter}`, { picked: false });
    expect(unpicked.status).toBe(200);
    expect(unpicked.body.picked).toBe(false);
    expect(await pickedOf(api)).toEqual({ [boter]: false });

    await api.patch(`/api/list/items/${boter}`, { picked: true });
    expect(await pickedOf(api)).toEqual({ [boter]: true });
  });

  it('refuses a picked that is not true or false', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    expect((await api.patch(`/api/list/items/${boter}`, { picked: 'yes' })).status).toBe(400);
  });

  it('Check all / none picks or unpicks every Item', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    const melk = await addToList(api, 'melk');

    expect((await api.post('/api/list/picked', { picked: false })).status).toBe(200);
    expect(await pickedOf(api)).toEqual({ [boter]: false, [melk]: false });

    await api.post('/api/list/picked', { picked: true });
    expect(await pickedOf(api)).toEqual({ [boter]: true, [melk]: true });

    expect((await api.post('/api/list/picked', { picked: 1 })).status).toBe(400);
  });

  it('Validation takes only the Picked Items and unpicks them', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    const melk = await addToList(api, 'melk');
    await api.patch(`/api/list/items/${melk}`, { picked: false });

    const trip = await api.post('/api/trips');
    expect(trip.status).toBe(201);
    expect(trip.body.items.map((item: { itemId: number }) => item.itemId)).toEqual([boter]);
    expect(await pickedOf(api)).toEqual({ [boter]: false, [melk]: false });
  });

  it('with nothing Picked, Validation says so instead of making an empty Trip', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    await api.patch(`/api/list/items/${boter}`, { picked: false });

    const res = await api.post('/api/trips');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/nothing is picked/i);
    expect((await api.get('/api/trips/latest')).status).toBe(404);
  });

  it('validating again while a draft is open plans the draft Items again', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    await api.post('/api/trips');
    const melk = await addToList(api, 'melk');

    const again = await api.post('/api/trips');
    expect(again.status).toBe(201);
    expect(again.body.items.map((item: { itemId: number }) => item.itemId).sort()).toEqual([boter, melk].sort());
  });

  it('extending an open Trip adds only the Picked Items that are not on it', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);
    const melk = await addToList(api, 'melk');
    const hagel = await addToList(api, 'hagelslag');
    await api.patch(`/api/list/items/${hagel}`, { picked: false });

    const question = await api.post('/api/trips');
    expect(question.body.newItems.map((item: { itemId: number }) => item.itemId)).toEqual([melk]);
    const extended = await api.post('/api/trips', { open: 'extend' });
    const onTrip = extended.body.storeLists.flatMap((l: { items: Array<{ itemId: number }> }) => l.items.map((i) => i.itemId));
    expect(onTrip.sort()).toEqual([boter, melk].sort());
    expect(await pickedOf(api)).toEqual({ [boter]: false, [melk]: false, [hagel]: false });
  });

  it('replacing the open Trip with nothing Picked says so and leaves the Trip open', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);

    const res = await api.post('/api/trips', { open: 'replace' });
    expect(res.status).toBe(409);
    expect((await api.get('/api/trips/latest')).body).toMatchObject({ id: draft.body.id, status: 'confirmed' });
  });
});
