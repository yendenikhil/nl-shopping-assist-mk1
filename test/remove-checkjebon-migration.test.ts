import { describe, expect, it } from 'vitest';
import { databaseFromBeforeTheSwitch } from './support/before-the-switch.ts';
import { aListing, FakeConnector } from './support/fake-price-source.ts';
import { createTestApp } from './support/test-app.ts';

/**
 * As the daily import left it on 18 December, Vomar's part of Checkjebon unchanged since
 * 10 September: a Vomar Listing only ever imported, one fetched live the same day, one gone from the
 * dataset in August, one whose live price of the 16th later imports overwrote, and an AH Listing
 * whose part changes daily.
 */
const databaseFromCheckjebon = () =>
  databaseFromBeforeTheSwitch((before) => {
    before.listing({ store: 'vomar', name: 'melk', updatedAt: '2026-12-18T07:00:00.000Z' });
    before.listing({ store: 'vomar', name: 'karnemelk', updatedAt: '2026-12-18T09:00:00.000Z', liveAt: '2026-12-18T09:00:00.000Z' });
    before.listing({ store: 'vomar', name: 'geitenmelk', updatedAt: '2026-08-01T07:00:00.000Z' });
    before.listing({ store: 'vomar', name: 'sojamelk', updatedAt: '2026-12-18T07:00:00.000Z', liveAt: '2026-12-16T09:00:00.000Z' });
    before.listing({ store: 'ah', name: 'chocolademelk', updatedAt: '2026-12-18T07:00:00.000Z' });
    before.unchangedSince('vomar', '2026-09-10T07:00:00.000Z');
    before.unchangedSince('ah', '2026-12-18T07:00:00.000Z');
    before.imported('2026-12-17T07:00:00.000Z');
    before.imported('2026-12-18T07:00:00.000Z');
  });

type Found = { id: number; name: string; updatedAt: string; liveAt: string | null };
type TestApp = ReturnType<typeof createTestApp>;

const search = async (api: TestApp, q: string): Promise<Found[]> =>
  (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;

const offered = async (api: TestApp) => (await search(api, 'melk')).map((listing) => listing.name).sort();

describe('Removing Checkjebon', () => {
  it("keeps dating a frozen Store's prices by when they last changed, leaving live ones alone", async () => {
    const api = createTestApp({ db: databaseFromCheckjebon(), now: '2026-12-19T12:00:00Z' });

    const results = await search(api, 'melk');

    expect(Object.fromEntries(results.map((l) => [l.name, [l.updatedAt, l.liveAt]]))).toEqual({
      melk: ['2026-09-10T07:00:00.000Z', null],
      karnemelk: ['2026-12-18T09:00:00.000Z', '2026-12-18T09:00:00.000Z'],
      sojamelk: ['2026-09-10T07:00:00.000Z', null],
      chocolademelk: ['2026-12-18T07:00:00.000Z', null],
    });
  });

  // #75: a Store not yet refreshed keeps the rule it had.
  it('still does not offer what the last import left out, until the Store is refreshed', async () => {
    const api = createTestApp({ db: databaseFromCheckjebon(), now: '2026-12-19T12:00:00Z' });

    expect(await offered(api)).toEqual(['chocolademelk', 'karnemelk', 'melk', 'sojamelk']);
  });

  it('offers it again once a Connector sees it, and offers what the live Jumbo search brings', async () => {
    const geitenmelk = aListing({ store: 'vomar', storeListingId: 'geitenmelk', name: 'geitenmelk' });
    const vomar = new FakeConnector('vomar', [geitenmelk]);
    const jumbo = new FakeConnector('jumbo', [aListing({ store: 'jumbo', storeListingId: '1PAK', name: 'havermelk' })]);
    const db = databaseFromCheckjebon();
    const api = createTestApp({ db, connectors: [vomar, jumbo], now: '2026-12-19T12:00:00Z' });
    const { id } = db.prepare(`SELECT id FROM listings WHERE name = 'geitenmelk'`).get() as { id: number };

    await api.post('/api/listings/refresh', { listingIds: [id] });
    await api.get('/api/list/autocomplete/jumbo?q=melk');

    expect(await offered(api)).toEqual(['chocolademelk', 'geitenmelk', 'havermelk', 'karnemelk', 'melk', 'sojamelk']);
  });

  it("offers what the Store's first refresh brings, and drops what it lacks", async () => {
    const range = ['geitenmelk', 'melk', 'karnemelk'].map((name) => aListing({ store: 'vomar', storeListingId: name, name }));
    const vomar = new FakeConnector('vomar').serveRange(range);
    const api = createTestApp({ db: databaseFromCheckjebon(), connectors: [vomar], now: '2026-12-19T12:00:00Z' });

    await api.post('/api/catalogue/refresh/vomar');

    expect(await offered(api)).toEqual(['chocolademelk', 'geitenmelk', 'karnemelk', 'melk']);
  });

  it('drops the record of the imports and the fingerprints', () => {
    const db = databaseFromCheckjebon();

    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((row) => row.name);
    const columns = db.prepare(`SELECT name FROM pragma_table_info('stores')`).all().map((row) => row.name);
    expect(tables).not.toContain('baseline_imports');
    expect(columns.filter((name) => String(name).startsWith('catalogue_'))).toEqual([]);
  });
});
