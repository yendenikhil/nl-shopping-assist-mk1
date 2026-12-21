import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0016: every Trip change writes an Activity entry; the Trip shows who ticked, confirmed and
// closed; ticks, taking an Item off, option rejections, Suggestions and Stores left out can be undone.
// Seam: the HTTP API (the Trip, List and Activity routes), two Members over one database.

const catalogue = [
  aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'dirk', name: 'Campina Halfvolle melk', priceCents: 169, sizeText: '1 l' }),
];

type Api = ReturnType<typeof createTestApp>;
interface Entry {
  id: number;
  text: string;
  undone: boolean;
  canUndo: boolean;
  changedSince: { by: string } | null;
}
interface StoreListItem {
  itemId: number;
  ticked: boolean;
  tickedBy: string | null;
}

async function aHousehold(): Promise<{ nik: Api; anna: Api }> {
  const nik = createTestApp({ listings: catalogue, memberName: 'Nik' });
  await nik.refreshCatalogue();
  const anna = createTestApp({ db: nik.deps.db, memberName: 'Anna' });
  return { nik, anna };
}

async function addToList(api: Api, query: string): Promise<number> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results as Array<{ id: number }>;
  return (await api.post('/api/list/items', { listingId: found!.id })).body.id;
}
const activity = async (api: Api): Promise<Entry[]> => (await api.get('/api/activity')).body.entries;
const texts = async (api: Api) => (await activity(api)).map((e) => e.text);
const undo = async (api: Api, entry: Entry) => api.post(`/api/activity/${entry.id}/undo`);
const tickOf = async (api: Api, tripId: number, itemId: number): Promise<StoreListItem> =>
  (await api.get(`/api/trips/${tripId}`)).body.storeLists.flatMap((l: { items: StoreListItem[] }) => l.items).find((i: StoreListItem) => i.itemId === itemId);

async function aShoppedTrip(confirm = true) {
  const { nik, anna } = await aHousehold();
  const boter = await addToList(nik, 'botergoud');
  const melk = await addToList(nik, 'halfvolle');
  const tripId = (await nik.post('/api/trips')).body.id as number;
  if (confirm) await anna.post(`/api/trips/${tripId}/confirm`);
  return { nik, anna, tripId, boter, melk };
}

describe('Who ticked, confirmed and closed', () => {
  it('shows who ticked an Item and who confirmed and closed the Trip', async () => {
    const { nik, anna, tripId, boter } = await aShoppedTrip();
    nik.clock.set('2026-12-08T14:02:00Z');
    await nik.patch(`/api/trips/${tripId}/items/${boter}`, { ticked: true });

    expect(await tickOf(anna, tripId, boter)).toMatchObject({ ticked: true, tickedBy: 'Nik' });
    const open = (await anna.get(`/api/trips/${tripId}`)).body;
    expect(open).toMatchObject({ confirmedBy: 'Anna', closedBy: null });

    await nik.post(`/api/trips/${tripId}/close`);
    expect((await anna.get(`/api/trips/${tripId}`)).body).toMatchObject({ confirmedBy: 'Anna', closedBy: 'Nik' });
  });
});

describe('Every Trip change writes an entry', () => {
  it('records Validation, ticks, confirming, going back to draft, closing and Price checks', async () => {
    const { nik, anna, tripId, boter } = await aShoppedTrip();
    await nik.patch(`/api/trips/${tripId}/items/${boter}`, { ticked: true });
    await nik.patch(`/api/trips/${tripId}/items/${boter}`, { ticked: false });
    await anna.post(`/api/trips/${tripId}/back-to-draft`);
    await anna.post(`/api/trips/${tripId}/price-check`);
    await anna.post(`/api/trips/${tripId}/confirm`);
    await nik.post(`/api/trips/${tripId}/close`);

    expect(await texts(nik)).toEqual([
      'Nik closed the Trip',
      'Anna confirmed the Trip',
      'Anna checked prices',
      'Anna took the Trip back to draft',
      'Nik unticked Campina Botergoud gezouten',
      'Nik ticked Campina Botergoud gezouten',
      'Anna confirmed the Trip',
      'Nik validated the List (2 Items)',
      'Nik added Campina Halfvolle melk',
      'Nik added Campina Botergoud gezouten',
    ]);
  });

  it('cannot undo Validation, Price checks or closing', async () => {
    const { nik, tripId } = await aShoppedTrip();
    await nik.post(`/api/trips/${tripId}/price-check`);
    await nik.post(`/api/trips/${tripId}/close`);
    const entries = await activity(nik);
    for (const text of ['Nik closed the Trip', 'Nik checked prices', 'Nik validated the List (2 Items)']) {
      expect(entries.find((e) => e.text === text)).toMatchObject({ canUndo: false });
    }
    expect((await undo(nik, entries.find((e) => e.text === 'Nik closed the Trip')!)).status).toBe(400);
  });
});

describe('Undoing a tick', () => {
  it('unticks it, and the undo can be undone', async () => {
    const { nik, anna, tripId, boter } = await aShoppedTrip();
    await nik.patch(`/api/trips/${tripId}/items/${boter}`, { ticked: true });

    expect((await undo(anna, (await activity(anna))[0]!)).status).toBe(200);
    expect(await tickOf(anna, tripId, boter)).toMatchObject({ ticked: false, tickedBy: null });

    expect((await undo(nik, (await activity(nik))[0]!)).status).toBe(200);
    expect(await tickOf(anna, tripId, boter)).toMatchObject({ ticked: true, tickedBy: 'Nik' });
  });

  it('says it changed since when another Member unticked it', async () => {
    const { nik, anna, tripId, boter } = await aShoppedTrip();
    await nik.patch(`/api/trips/${tripId}/items/${boter}`, { ticked: true });
    const tick = (await activity(nik))[0]!;
    await anna.patch(`/api/trips/${tripId}/items/${boter}`, { ticked: false });

    const res = await undo(nik, tick);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('changed since by Anna');
  });
});

describe('Taking an Item off the Trip', () => {
  it('no longer needs a question, writes an entry, and can be undone with what was decided for it', async () => {
    const { nik, anna, tripId, melk } = await aShoppedTrip(false);
    const options = (await nik.get(`/api/trips/${tripId}`)).body.items.find((i: { itemId: number }) => i.itemId === melk).options as Array<{ listingId: number }>;
    await nik.post(`/api/trips/${tripId}/items/${melk}/rejections`, { listingId: options[0]!.listingId });
    await anna.delete(`/api/trips/${tripId}/items/${melk}`);
    expect((await texts(anna))[0]).toBe('Anna took Campina Halfvolle melk off the Trip');

    const res = await undo(nik, (await activity(nik))[0]!);
    expect(res.status).toBe(200);
    const trip = (await nik.get(`/api/trips/${tripId}`)).body;
    expect(trip.items.map((i: { itemId: number }) => i.itemId)).toContain(melk);
    expect(trip.rejectedOptions).toHaveLength(1);
    const picked = (await nik.get('/api/list')).body.items.find((i: { id: number }) => i.id === melk).picked;
    expect(picked).toBe(false);
  });

  it('says it changed since when the Item is on the Trip again', async () => {
    const { nik, anna, tripId, melk } = await aShoppedTrip(false);
    await anna.delete(`/api/trips/${tripId}/items/${melk}`);
    const takeOff = (await activity(anna))[0]!;
    await nik.patch(`/api/list/items/${melk}`, { picked: true });
    await nik.post('/api/trips');

    const res = await undo(nik, takeOff);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('changed since by Nik');
  });
});

describe('Rejecting an option and leaving a Store out', () => {
  it('records and undoes them, and taking a rejection back', async () => {
    const { nik, anna, tripId, melk } = await aShoppedTrip(false);
    const best = (await nik.get(`/api/trips/${tripId}`)).body.items.find((i: { itemId: number }) => i.itemId === melk).best.listingId;
    await nik.post(`/api/trips/${tripId}/items/${melk}/rejections`, { listingId: best });
    await anna.post(`/api/trips/${tripId}/excluded-stores`, { store: 'dirk' });
    expect(await texts(nik)).toEqual(expect.arrayContaining(['Anna left Dirk out of the Trip', 'Nik rejected Campina Halfvolle melk for Campina Halfvolle melk']));

    await undo(nik, (await activity(nik))[0]!);
    expect((await nik.get(`/api/trips/${tripId}`)).body.excludedStores).toEqual([]);
    await undo(anna, (await activity(anna)).find((e) => e.text.startsWith('Nik rejected'))!);
    expect((await nik.get(`/api/trips/${tripId}`)).body.rejectedOptions).toEqual([]);

    await nik.post(`/api/trips/${tripId}/items/${melk}/rejections`, { listingId: best });
    await nik.delete(`/api/trips/${tripId}/items/${melk}/rejections/${best}`);
    expect((await texts(nik))[0]).toBe('Nik took back the rejection of Campina Halfvolle melk for Campina Halfvolle melk');
  });
});

describe('Suggestions on the Trip', () => {
  const boter250 = aListing({ store: 'dirk', storeListingId: 'boter-250', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
  const boter500 = aListing({ store: 'dirk', storeListingId: 'boter-500', name: 'Campina Botergoud gezouten', priceCents: 568, sizeText: '500 g' });

  async function aTripWithSuggestion() {
    const nik = createTestApp({ listings: [boter250, boter500], memberName: 'Nik' });
    await nik.refreshCatalogue();
    const anna = createTestApp({ db: nik.deps.db, memberName: 'Anna' });
    const small = ((await nik.get('/api/search?q=botergoud')).body.results as Array<{ id: number; sizeText: string }>).find((r) => r.sizeText === '250 g')!;
    const item = (await nik.post('/api/list/items', { listingId: small.id })).body.id as number;
    const trip = (await nik.post('/api/trips')).body;
    return { nik, anna, item, tripId: trip.id as number, suggestion: trip.items[0].suggestions[0].id as string };
  }

  it('records accepting one and undoes it', async () => {
    const { nik, anna, item, tripId, suggestion } = await aTripWithSuggestion();
    await nik.post(`/api/trips/${tripId}/items/${item}/suggestions/${suggestion}/accept`);
    expect((await texts(anna))[0]).toBe('Nik accepted a suggestion for Campina Botergoud gezouten');
    expect((await nik.get(`/api/trips/${tripId}`)).body.items[0].acceptedSuggestions).toEqual([suggestion]);

    await undo(anna, (await activity(anna))[0]!);
    expect((await nik.get(`/api/trips/${tripId}`)).body.items[0].acceptedSuggestions).toEqual([]);
  });

  it('records rejecting one and undoes it', async () => {
    const { nik, anna, item, tripId, suggestion } = await aTripWithSuggestion();
    const res = await nik.app.request(`/api/trips/${tripId}/items/${item}/suggestions/${suggestion}/reject`, { method: 'POST' });
    expect(res.headers.get('x-activity-entry')).toBeTruthy();
    expect((await texts(anna))[0]).toBe('Nik rejected a suggestion for Campina Botergoud gezouten');

    await undo(anna, (await activity(anna))[0]!);
    expect((await nik.get(`/api/trips/${tripId}`)).body.items[0].suggestions).toHaveLength(1);
  });
});
