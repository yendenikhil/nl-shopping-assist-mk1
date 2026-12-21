import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { StoreBlockedError, StoreNetworkError } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// #139, ADR-0014: the Getting started card on the List: how each used Store's prices are coming in,
// a checklist ticked from what the Household has done, and a first line for a Member who joined.
// Seam 1, the HTTP API.

const PASSWORD = 'correct horse battery';
type Api = ReturnType<typeof createTestApp>;
const card = async (api: Api) => (await api.get('/api/getting-started')).body;
const rowOf = async (api: Api, code: string) => (await card(api)).stores.find((s: { store: { code: string } }) => s.store.code === code);
const vomar = () => new FakeConnector('vomar').serveRange([aListing({ store: 'vomar', name: 'Melk' }), aListing({ store: 'vomar', name: 'Brood' })]);

describe('a Store being filled', () => {
  it('reads prices, with about how long is left from when the Store was chosen', async () => {
    const api = createTestApp({ connectors: [vomar(), new FakeConnector('ah')], stores: { allowed: ['ah', 'vomar'], chosen: ['ah'] }, now: '2026-12-09T10:00:00Z' });
    await api.patch('/api/settings/stores', { used: ['ah', 'vomar'] });
    expect(await rowOf(api, 'vomar')).toMatchObject({ state: 'filling', minutesLeft: 3 });

    api.clock.set(new Date('2026-12-09T10:02:00Z'));
    expect(await rowOf(api, 'vomar')).toMatchObject({ state: 'filling', minutesLeft: 1 });

    api.clock.set(new Date('2026-12-09T10:20:00Z'));
    expect((await rowOf(api, 'vomar')).minutesLeft).toBe(1);
  });

  it('is ready with the number of products once it answered', async () => {
    const api = createTestApp({ connectors: [vomar()], now: '2026-12-09T10:00:00Z' });
    await api.refresh('vomar');
    expect(await rowOf(api, 'vomar')).toEqual({ store: { code: 'vomar', name: 'Vomar' }, state: 'ready', products: 2 });
  });

  it('is no answer when it could not be reached, and refused when it blocked us', async () => {
    const connector = vomar();
    const api = createTestApp({ connectors: [connector], now: '2026-12-09T10:00:00Z' });
    connector.failWith = new StoreNetworkError('Vomar: timeout');
    await api.refresh('vomar');
    expect((await rowOf(api, 'vomar')).state).toBe('no answer');

    connector.failWith = new StoreBlockedError('Vomar: HTTP 403');
    await api.refresh('vomar');
    expect((await rowOf(api, 'vomar')).state).toBe('refused');
  });

  it('has a row only for the Stores this Household uses', async () => {
    const api = createTestApp({ connectors: [vomar(), new FakeConnector('ah')], stores: { allowed: ['ah', 'vomar'], chosen: ['ah'] } });
    expect((await card(api)).stores.map((s: { store: { code: string } }) => s.store.code)).toEqual(['ah']);
  });

  it("says Jumbo's range is never read in full and counts the products learned from searches", async () => {
    const api = createTestApp({ connectors: [new FakeConnector('jumbo')], listings: [aListing({ store: 'jumbo', name: 'Melk' }), aListing({ store: 'jumbo', name: 'Kaas' })] });
    await api.refreshCatalogue();
    expect(await rowOf(api, 'jumbo')).toEqual({ store: { code: 'jumbo', name: 'Jumbo' }, state: 'learning', products: 2 });
  });
});

describe('the checklist', () => {
  it('starts with nothing ticked', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah')] });
    expect((await card(api)).checklist).toEqual({ list: false, invite: false, alerts: { done: false, topic: null }, branches: false });
  });

  it('ticks add what you buy once the List has an Item', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah')], listings: [aListing({ name: 'Melk' })] });
    await api.refreshCatalogue();
    const id = (await api.get('/api/search?q=melk')).body.results[0].id;
    await api.post('/api/list/items', { listingId: id });
    expect((await card(api)).checklist.list).toBe(true);
  });

  it('ticks invite once the Household made an Invitation', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah')] });
    await api.post('/api/invitations');
    expect((await card(api)).checklist.invite).toBe(true);
  });

  it('ticks alerts once ntfy is set, and names the topic as soon as there is one', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah')] });
    await api.patch('/api/settings', { ntfyTopic: 'thuis-aanbiedingen' });
    expect((await card(api)).checklist.alerts).toEqual({ done: false, topic: 'thuis-aanbiedingen' });
    await api.patch('/api/settings', { ntfyServerUrl: 'https://ntfy.sh' });
    expect((await card(api)).checklist.alerts).toEqual({ done: true, topic: 'thuis-aanbiedingen' });
  });

  it('ticks Home branches once one is entered', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('dirk')] });
    await api.patch('/api/settings', { homeBranches: { dirk: 'Sierplein' } });
    expect((await card(api)).checklist.branches).toBe(true);
  });
});

describe('a Member who joined', () => {
  async function joined() {
    const db = openDatabase(':memory:');
    db.prepare('UPDATE households SET name = ? WHERE id = 1').run('Thuis');
    const inside = createTestApp({ db, connectors: [new FakeConnector('ah'), new FakeConnector('dirk'), new FakeConnector('vomar')], stores: { allowed: ['ah', 'dirk', 'vomar'], chosen: ['ah', 'dirk'] } });
    const { token } = (await inside.post('/api/invitations')).body;
    const newcomer = createTestApp({ db, signedIn: false, stores: { allowed: [], chosen: [] } });
    expect((await newcomer.post(`/api/invitations/${token}`, { name: 'Anna', password: PASSWORD })).status).toBe(201);
    return { inside, newcomer };
  }

  it('sees who they joined and which Stores prices are compared at', async () => {
    const { newcomer } = await joined();
    expect((await card(newcomer)).welcome).toBe('You joined Thuis with Member of Household 1. It compares prices at AH and Dirk; change this under Settings.');
  });

  it('is not what the first Member of the Household sees', async () => {
    const { inside } = await joined();
    expect((await card(inside)).welcome).toBeNull();
  });
});

describe('hiding the card', () => {
  it('shows after an upgrade, as it would anywhere, and is hidden and shown again by one Member only', async () => {
    const db = openDatabase(':memory:');
    const mine = createTestApp({ db, connectors: [new FakeConnector('ah')] });
    expect((await card(mine)).hidden).toBe(false);

    const { token } = (await mine.post('/api/invitations')).body;
    const other = createTestApp({ db, signedIn: false });
    await other.post(`/api/invitations/${token}`, { name: 'Anna', password: PASSWORD });

    await mine.put('/api/getting-started/hidden', { hidden: true });
    expect((await card(mine)).hidden).toBe(true);
    expect((await card(other)).hidden).toBe(false);

    await mine.put('/api/getting-started/hidden', { hidden: false });
    expect((await card(mine)).hidden).toBe(false);
  });

  it('refuses anything but true or false', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah')] });
    expect((await api.put('/api/getting-started/hidden', { hidden: 'yes' })).status).toBe(400);
  });
});

describe('search while a Store fills', () => {
  it('shows the prices in so far and names the Stores still coming, with minutes left', async () => {
    const api = createTestApp({
      connectors: [new FakeConnector('ah'), vomar()],
      listings: [aListing({ store: 'ah', name: 'Melk' })],
      stores: { allowed: ['ah', 'vomar'], chosen: ['ah'] },
      now: '2026-12-09T10:00:00Z',
    });
    await api.refreshCatalogue();
    await api.patch('/api/settings/stores', { used: ['ah', 'vomar'] });
    const found = (await api.get('/api/search?q=melk')).body;
    expect(found.results.map((r: { store: { code: string } }) => r.store.code)).toEqual(['ah']);
    expect(found.stillComing).toEqual([{ store: { code: 'vomar', name: 'Vomar' }, minutesLeft: 3 }]);
  });

  it('names no Store once every Store has answered', async () => {
    const api = createTestApp({ connectors: [vomar()], listings: [aListing({ store: 'vomar', name: 'Melk' })] });
    await api.refreshCatalogue();
    expect((await api.get('/api/search?q=melk')).body.stillComing).toEqual([]);
  });
});
