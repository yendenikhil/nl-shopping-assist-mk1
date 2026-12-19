import { describe, expect, it } from 'vitest';
import { StoreBlockedError } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const melk = (store: 'ah' | 'jumbo' | 'dirk' | 'vomar') => aListing({ store, storeListingId: '1', name: `Melk ${store}` });

describe('Refreshing every Store', () => {
  it('refreshes each Store that can be, and one failing does not stop the Stores after it', async () => {
    const ah = new FakeConnector('ah').serveRange([melk('ah')]);
    ah.failWith = new StoreBlockedError('AH: HTTP 403');
    const jumbo = new FakeConnector('jumbo'); // no whole range
    const dirk = new FakeConnector('dirk').serveRange([melk('dirk')]);
    const api = createTestApp({ connectors: [ah, jumbo, dirk] });

    const res = await api.post('/api/catalogue/refresh');

    expect(res).toEqual({
      status: 200,
      body: {
        refreshes: [
          { store: 'ah', error: 'AH: HTTP 403', kind: 'blocked' },
          { store: 'dirk', listings: 1, created: 1, updated: 0 },
        ],
      },
    });
  });

  // Jumbo's range may not be crawled: its refresh only re-prices the Listings the Catalogue has.
  it('skips Jumbo while the Catalogue has no Jumbo Listing to re-price', async () => {
    const jumbo = new FakeConnector('jumbo').serveRange([]);
    const vomar = new FakeConnector('vomar').serveRange([melk('vomar')]);
    const api = createTestApp({ connectors: [jumbo, vomar] });

    const all = await api.post('/api/catalogue/refresh');
    const one = await api.post('/api/catalogue/refresh/jumbo');

    expect(all.body.refreshes).toEqual([
      { store: 'jumbo', skipped: 'No Listings of "jumbo" to re-price yet' },
      { store: 'vomar', listings: 1, created: 1, updated: 0 },
    ]);
    expect(one).toEqual({ status: 400, body: { error: 'No Listings of "jumbo" to re-price yet' } });
    expect(jumbo.knownRefs).toEqual([]);
    expect((await api.get('/api/connectors')).body.broken).toEqual([]);
    expect((await api.get('/api/catalogue/refreshes')).body.refreshes).toContainEqual({
      store: 'jumbo',
      lastSuccess: null,
      lastAttempt: null,
    });
  });

  it('re-prices Jumbo once the Catalogue has Jumbo Listings', async () => {
    const jumbo = new FakeConnector('jumbo').serveRange([melk('jumbo')]);
    const api = createTestApp({ connectors: [jumbo], listings: [melk('jumbo')] });
    await api.post('/api/catalogue/import');

    const res = await api.post('/api/catalogue/refresh');

    expect(res.body.refreshes).toEqual([{ store: 'jumbo', listings: 1, created: 0, updated: 1 }]);
  });
});
