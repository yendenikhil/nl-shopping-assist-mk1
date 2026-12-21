import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createHousehold } from '../../../src/features/households/households.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0016: every List change writes an Activity entry; the Activity page reads them; any Member undoes
// an entry nothing has changed since. Seam: the HTTP API (the Activity and the List routes).

const catalogue = [
  aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'Campina Volle melk', priceCents: 159, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'De Ruijter Hagelslag puur', priceCents: 289, sizeText: '390 g' }),
];

type Api = ReturnType<typeof createTestApp>;
interface Entry {
  id: number;
  at: string;
  member: string;
  text: string;
  short: string;
  undone: boolean;
  canUndo: boolean;
  changedSince: { by: string; at: string } | null;
}

/** Two Members of one Household, each with their own phone, over one database. */
async function aHousehold(): Promise<{ nik: Api; anna: Api }> {
  const nik = createTestApp({ listings: catalogue, memberName: 'Nik' });
  await nik.refreshCatalogue();
  const anna = createTestApp({ db: nik.deps.db, memberName: 'Anna' });
  return { nik, anna };
}

async function listingId(api: Api, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  return (res.body.results as Array<{ id: number }>)[0]!.id;
}
async function addToList(api: Api, query: string, quantity = 1): Promise<number> {
  return (await api.post('/api/list/items', { listingId: await listingId(api, query), quantity })).body.id;
}
const activity = async (api: Api): Promise<Entry[]> => (await api.get('/api/activity')).body.entries;
const texts = async (api: Api) => (await activity(api)).map((e) => e.text);
const list = async (api: Api) => (await api.get('/api/list')).body.items as Array<{ id: number; quantity: number; picked: boolean }>;

describe('What a List change writes', () => {
  it('records who added and removed an Item, newest first', async () => {
    const { nik, anna } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    await anna.delete(`/api/list/items/${melk}`);

    expect(await texts(nik)).toEqual(['Anna removed Campina Halfvolle melk', 'Nik added Campina Halfvolle melk']);
  });

  it('records a quantity change with what it was before, and nothing for a change that changes nothing', async () => {
    const { nik } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    await nik.patch(`/api/list/items/${melk}`, { quantity: 3 });
    await nik.patch(`/api/list/items/${melk}`, { quantity: 3 });

    expect((await texts(nik))[0]).toBe('Nik changed Campina Halfvolle melk from 1 to 3');
    expect(await texts(nik)).toHaveLength(2);
  });

  it('records Picked, fallback, Product, and check all / none', async () => {
    const { nik } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    await addToList(nik, 'hagelslag');
    await nik.patch(`/api/list/items/${melk}`, { picked: false });
    await nik.patch(`/api/list/items/${melk}`, { fallbackListingId: await listingId(nik, 'volle melk') });
    await nik.put(`/api/list/items/${melk}/product`, { listingId: await listingId(nik, 'botergoud') });
    await nik.post('/api/list/picked', { picked: false });

    expect(await texts(nik)).toEqual([
      'Nik unpicked all Items',
      'Nik changed Campina Halfvolle melk to Campina Botergoud gezouten',
      'Nik set the fallback of Campina Halfvolle melk to Campina Volle melk',
      'Nik unpicked Campina Halfvolle melk',
      'Nik added De Ruijter Hagelslag puur',
      'Nik added Campina Halfvolle melk',
    ]);
  });

  it('records Clear all as one entry', async () => {
    const { nik } = await aHousehold();
    await addToList(nik, 'halfvolle');
    await addToList(nik, 'hagelslag');
    await nik.delete('/api/list');

    expect((await texts(nik))[0]).toBe('Nik cleared the List (2 Items)');
    expect(await texts(nik)).toHaveLength(3);
  });

  it('shows a removed Member as "(removed)" and a renamed Member by the new name', async () => {
    const { nik, anna } = await aHousehold();
    await addToList(anna, 'halfvolle');
    const { db } = nik.deps;
    db.prepare("UPDATE members SET name = 'Anne' WHERE name = 'Anna'").run();
    expect((await activity(nik))[0]!.member).toBe('Anne');
    db.prepare("DELETE FROM sign_ins WHERE member_id = (SELECT id FROM members WHERE name = 'Anne')").run();
    db.prepare("DELETE FROM members WHERE name = 'Anne'").run();
    expect((await activity(nik))[0]!.member).toBe('Anna (removed)');
  });

  it('is seen by the Household only', async () => {
    const { nik } = await aHousehold();
    await addToList(nik, 'halfvolle');
    createHousehold(nik.deps.db, 'Other');
    const other = createTestApp({ db: nik.deps.db, householdId: 2 });
    expect(await activity(other)).toEqual([]);
    expect((await createTestApp({ signedIn: false }).get('/api/activity')).status).toBe(401);
  });
});

describe('Undo', () => {
  it('undoes a removal, and the undo is an entry that can be undone', async () => {
    const { nik, anna } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    await nik.delete(`/api/list/items/${melk}`);
    const [removal] = await activity(anna);

    expect((await anna.post(`/api/activity/${removal!.id}/undo`)).status).toBe(200);
    expect((await list(anna)).map((i) => i.id)).toEqual([melk]);
    const [undo, again] = await activity(anna);
    expect(undo!.text).toBe('Anna undid "Nik removed Campina Halfvolle melk"');
    expect(again!.undone).toBe(true);
    expect(again!.canUndo).toBe(false);

    await nik.post(`/api/activity/${undo!.id}/undo`);
    expect(await list(nik)).toEqual([]);
  });

  it('undoes a quantity, a new Item, Clear all and Check none', async () => {
    const { nik } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    await nik.patch(`/api/list/items/${melk}`, { quantity: 4 });
    await nik.post(`/api/activity/${(await activity(nik))[0]!.id}/undo`);
    expect((await list(nik))[0]!.quantity).toBe(1);

    await nik.post('/api/list/picked', { picked: false });
    await nik.post(`/api/activity/${(await activity(nik))[0]!.id}/undo`);
    expect((await list(nik))[0]!.picked).toBe(true);

    await nik.delete('/api/list');
    await nik.post(`/api/activity/${(await activity(nik))[0]!.id}/undo`);
    expect((await list(nik)).map((i) => i.id)).toEqual([melk]);

    const added = (await activity(nik)).find((e) => e.text === 'Nik added Campina Halfvolle melk')!;
    await nik.patch(`/api/list/items/${melk}`, { quantity: 1 }); // changes nothing
    await nik.post(`/api/activity/${added.id}/undo`).then((res) => expect(res.status).toBe(409)); // changed since
  });

  it('says "changed since by Nik" when something has changed since, and refuses', async () => {
    const { nik, anna } = await aHousehold();
    const melk = await addToList(anna, 'halfvolle');
    await anna.patch(`/api/list/items/${melk}`, { quantity: 2 });
    await nik.patch(`/api/list/items/${melk}`, { quantity: 5 });

    const entries = await activity(anna);
    const annasChange = entries.find((e) => e.text.startsWith('Anna changed'))!;
    expect(annasChange.canUndo).toBe(false);
    expect(annasChange.changedSince).toMatchObject({ by: 'Nik' });
    const res = await anna.post(`/api/activity/${annasChange.id}/undo`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('changed since by Nik');
    expect((await list(anna))[0]!.quantity).toBe(5);
  });

  it("does not undo another Household's entry", async () => {
    const { nik } = await aHousehold();
    await addToList(nik, 'halfvolle');
    createHousehold(nik.deps.db, 'Other');
    const other = createTestApp({ db: nik.deps.db, householdId: 2 });
    expect((await other.post(`/api/activity/${(await activity(nik))[0]!.id}/undo`)).status).toBe(404);
  });

  it('offers the bar the entry of a change in a response header', async () => {
    const { nik } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    const res = await nik.app.request(`/api/list/items/${melk}`, { method: 'DELETE' });
    const id = Number(res.headers.get('x-activity-entry'));
    expect((await activity(nik))[0]).toMatchObject({ id, short: 'Removed Campina Halfvolle melk' });
  });

  it('undoes taking and rejecting a Suggestion', async () => {
    const { nik } = await aHousehold();
    const melk = await addToList(nik, 'halfvolle');
    const { db } = nik.deps;
    db.prepare("INSERT INTO item_rejected_suggestions (household_id, item_id, suggestion_id, rejected_at) SELECT household_id, id, 'upsize-1', '2026-12-08T09:00:00Z' FROM items WHERE id = ?").run(melk);
    await nik.delete(`/api/list/items/${melk}/rejected-suggestions`);
    expect((await texts(nik))[0]).toBe('Nik forgot the rejected suggestions of Campina Halfvolle melk');
    await nik.post(`/api/activity/${(await activity(nik))[0]!.id}/undo`);
    expect(db.prepare('SELECT suggestion_id FROM item_rejected_suggestions WHERE item_id = ?').all(melk)).toHaveLength(1);
  });
});
