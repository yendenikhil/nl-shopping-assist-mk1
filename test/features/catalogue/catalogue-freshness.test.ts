import { describe, expect, it } from 'vitest';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Which Stores' prices may be old: those whose last successful Catalogue refresh is more than 8 days
// ago, or that never had one. Every page shows one line naming them (public/banner.js).

const STORES = ['ah', 'jumbo', 'dirk', 'vomar'] as const;
const NAMES = { ah: 'AH', jumbo: 'Jumbo', dirk: 'Dirk', vomar: 'Vomar' };

const old = (code: (typeof STORES)[number], refreshedAt: string | null) => ({
  store: { code, name: NAMES[code] },
  refreshedAt,
});

/** Every Store with a range of one Listing, the clock on a Friday night. */
function everyStore(now = '2026-12-04T02:00:00Z') {
  const connectors = STORES.map((store) => {
    const range = [aListing({ store, storeListingId: '1', name: `Melk ${store}` })];
    // `listings` too: what Jumbo's live search answers from.
    return new FakeConnector(store, range).serveRange(range);
  });
  const api = createTestApp({ connectors, now });
  const connector = (store: (typeof STORES)[number]) => connectors[STORES.indexOf(store)]!;
  return { api, connector };
}

type TestApp = ReturnType<typeof createTestApp>;

const storesWithOldPrices = async (api: TestApp) => (await api.get('/api/catalogue/status')).body.storesWithOldPrices;

/** Refreshes these Stores now; Jumbo needs a Listing to re-price, so it gets one first. */
async function refresh(api: TestApp, ...stores: ReadonlyArray<(typeof STORES)[number]>) {
  for (const store of stores) {
    if (store === 'jumbo') await api.get('/api/list/autocomplete/jumbo?q=melk');
    expect((await api.post(`/api/catalogue/refresh/${store}`)).status).toBe(200);
  }
}

describe('Freshness of the Catalogue', () => {
  it('names every Store that has never been refreshed, without a date', async () => {
    const { api } = everyStore();

    expect(await storesWithOldPrices(api)).toEqual(STORES.map((store) => old(store, null)));
  });

  it('names none while every Store was refreshed in the last 8 days', async () => {
    const { api } = everyStore();
    await refresh(api, ...STORES);
    expect(await storesWithOldPrices(api)).toEqual([]);

    api.clock.advanceDays(8);
    expect(await storesWithOldPrices(api)).toEqual([]);
  });

  it('names each Store over 8 days with the date of its last successful refresh, until the next one', async () => {
    const { api, connector } = everyStore();
    await refresh(api, ...STORES);
    api.clock.set('2026-12-11T02:00:00Z');
    await refresh(api, 'ah', 'jumbo');
    connector('dirk').failWith = new Error('boom');
    await api.post('/api/catalogue/refresh/dirk');

    api.clock.set('2026-12-12T02:00:01Z');
    expect(await storesWithOldPrices(api)).toEqual([old('dirk', '2026-12-04T02:00:00.000Z'), old('vomar', '2026-12-04T02:00:00.000Z')]);

    connector('dirk').failWith = undefined;
    await refresh(api, 'dirk');
    expect(await storesWithOldPrices(api)).toEqual([old('vomar', '2026-12-04T02:00:00.000Z')]);
  });
});
