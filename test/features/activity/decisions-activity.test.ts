import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0016 (#144): Match decisions, the Household's settings and "Stores we use" write Activity entries
// that can be undone; Members joining or being removed are recorded and cannot be. Seam: the HTTP API.

const pindakaas350 = aListing({ store: 'jumbo', storeListingId: 'j-350', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' });
const pindakaas650 = aListing({ store: 'dirk', storeListingId: 'd-650', name: 'Calvé Pindakaas', sizeText: '650 g' });
const ah = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const jumbo = aListing({ store: 'jumbo', storeListingId: 'j1', name: 'Campina Botergoud Ongezouten Roomboter 250 g', priceCents: 339, sizeText: '250 g' });
const dirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });

type Api = ReturnType<typeof createTestApp>;
const activity = async (api: Api) => (await api.get('/api/activity')).body.entries as Array<{ id: number; text: string; canUndo: boolean; undone: boolean }>;
const texts = async (api: Api) => (await activity(api)).map((e) => e.text);
const undoLatest = async (api: Api) => api.post(`/api/activity/${(await activity(api))[0]!.id}/undo`);
const pairsOf = (api: Api) =>
  api.deps.db.prepare('SELECT store_a || id_a AS a, store_b || id_b AS b, same FROM household_pairs ORDER BY 1, 2').all().map((r) => ({ ...r }));

async function matches() {
  const api = createTestApp({ listings: [pindakaas350, pindakaas650, ah, jumbo, dirk] });
  await api.refreshCatalogue();
  const idOf = async (q: string, store: string) => {
    const { results } = (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body;
    return (results as Array<{ id: number; store: { code: string } }>).find((l) => l.store.code === store)!.id;
  };
  return { api, idOf };
}

describe('Match decisions', () => {
  it('confirming and rejecting are entries, and undoing restores the pairs and the review queue exactly', async () => {
    const { api } = await matches();
    const before = pairsOf(api);
    const queue = (await api.get('/api/matches/review')).body.matches as Array<{ id: number; listing: { name: string } }>;
    const pindakaas = queue.find((m) => m.listing.name.includes('Pindakaas'))!;
    await api.post(`/api/matches/${pindakaas.id}/confirm`);
    expect((await texts(api))[0]).toMatch(/^Member of Household 1 confirmed .*Pindakaas/);
    expect(pairsOf(api)).not.toEqual(before);

    expect((await undoLatest(api)).status).toBe(200);
    expect(pairsOf(api)).toEqual(before);
    expect(((await api.get('/api/matches/review')).body.matches as Array<{ id: number }>).map((m) => m.id)).toContain(pindakaas.id);

    await api.post(`/api/matches/${pindakaas.id}/reject`);
    expect((await texts(api))[0]).toMatch(/rejected .*Pindakaas/);
    await undoLatest(api);
    expect(pairsOf(api)).toEqual(before);
  });

  it('linking and unlinking are entries; undoing an unlink puts the earlier "same" pairs back', async () => {
    const { api, idOf } = await matches();
    const dirkId = await idOf('botergoud', 'dirk');
    await api.post('/api/matches/link', { listingId: dirkId, otherListingId: await idOf('botergoud', 'ah') });
    const linked = pairsOf(api);
    expect((await texts(api))[0]).toMatch(/linked .*Botergoud/);

    await api.post('/api/matches/unlink', { listingId: dirkId });
    expect((await texts(api))[0]).toMatch(/unlinked .*Botergoud/);
    expect(pairsOf(api)).not.toEqual(linked);
    await undoLatest(api);
    expect(pairsOf(api)).toEqual(linked);

    // The undo of the unlink is an entry, and can be undone: unlinked again.
    await undoLatest(api);
    expect(pairsOf(api).every((p) => p.same === 0)).toBe(true);
  });

  it('refuses an undo once another decision about the same Listing was made', async () => {
    const { api, idOf } = await matches();
    const dirkId = await idOf('botergoud', 'dirk');
    await api.post('/api/matches/link', { listingId: dirkId, otherListingId: await idOf('botergoud', 'ah') });
    const link = (await activity(api))[0]!;
    await api.post('/api/matches/unlink', { listingId: dirkId });
    const res = await api.post(`/api/activity/${link.id}/undo`);
    expect(res.status).toBe(409);
  });
});

describe('Settings', () => {
  it('a settings change is an entry, one that changes nothing is not, and undo puts the old value back', async () => {
    const api = createTestApp();
    await api.patch('/api/settings', { moveThresholdCents: 100 });
    await api.patch('/api/settings', { moveThresholdCents: 100 });
    expect(await texts(api)).toEqual(['Member of Household 1 changed the move threshold from €0.50 to €1.00']);

    await undoLatest(api);
    expect((await api.get('/api/settings')).body.moveThresholdCents).toBe(50);
    await undoLatest(api);
    expect((await api.get('/api/settings')).body.moveThresholdCents).toBe(100);
  });

  it('"Stores we use" is an entry and undo restores the choice', async () => {
    const api = createTestApp({ stores: { allowed: ['ah', 'dirk'], chosen: ['ah'] } });
    await api.patch('/api/settings/stores', { used: ['ah', 'dirk'] });
    expect((await texts(api))[0]).toBe('Member of Household 1 changed the Stores we use to AH, Dirk');
    await undoLatest(api);
    const used = (await api.get('/api/settings/stores')).body.stores.filter((s: { used: boolean }) => s.used).map((s: { code: string }) => s.code);
    expect(used).toEqual(['ah']);
  });
});

describe('Members', () => {
  it('joining and being removed appear in the Activity and cannot be undone', async () => {
    const db = openDatabase(':memory:');
    const inside = createTestApp({ db });
    const stranger = createTestApp({ db, signedIn: false });
    const { token } = (await inside.post('/api/invitations')).body as { token: string };
    const joined = await stranger.post(`/api/invitations/${token}`, { name: 'Anna', password: 'correct horse battery' });
    expect(joined.status).toBeLessThan(300);
    expect((await texts(inside))[0]).toBe('Anna joined the Household');

    const members = (await inside.get('/api/members')).body.members as Array<{ id: number; name: string }>;
    await inside.delete(`/api/members/${members.find((m) => m.name === 'Anna')!.id}`);
    const entries = await activity(inside);
    expect(entries[0]!.text).toBe('Member of Household 1 removed Anna from the Household');
    expect(entries[1]!.text).toBe('Anna (removed) joined the Household');
    expect(entries.every((e) => !e.canUndo)).toBe(true);
    expect((await inside.post(`/api/activity/${entries[0]!.id}/undo`)).status).toBe(400);
  });
});
