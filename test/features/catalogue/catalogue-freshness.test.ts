import { describe, expect, it } from 'vitest';
import { CheckjebonPriceSource } from '../../../src/price-sources/checkjebon/checkjebon-price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// How fresh the Baseline catalogue is (#47, #48). The Checkjebon file has no date of its own, so
// the import asks GitHub when the file last changed. A Store frozen inside a file that still
// changes daily is caught by its own part of the catalogue staying the same across imports.

const milk = aListing({ store: 'dirk', storeListingId: '1', name: 'Halfvolle melk', priceCents: 109, sizeText: '1 l' });
const vomarMilk = aListing({ store: 'vomar', storeListingId: '9', name: 'Vomar halfvolle melk', priceCents: 99, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

async function vomarSearchResult(api: Api) {
  const { results } = (await api.get('/api/search?q=vomar%20halfvolle')).body;
  return results[0] as { updatedAt: string; prices: { fetched: { at: string } } };
}

/** Imports once a day, `days` times; Dirk's price moves every day, Vomar's never does. */
async function importDaily(api: Api, days: number, startCents = 109) {
  for (let day = 0; day < days; day++) {
    api.baseline.listings = [{ ...milk, priceCents: startCents + day }, vomarMilk];
    await api.post('/api/catalogue/import');
    api.clock.advanceDays(1);
  }
}

describe('Catalogue file date (#47)', () => {
  it('records when the catalogue file last changed with each import', async () => {
    const api = createTestApp({ now: '2026-12-09T07:00:00Z', listings: [milk] });
    api.baseline.fileChangedAt = '2026-12-09T06:41:00Z';

    await api.post('/api/catalogue/import');

    expect((await api.get('/api/catalogue/status')).body).toMatchObject({
      importedAt: '2026-12-09T07:00:00.000Z',
      fileChangedAt: '2026-12-09T06:41:00Z',
      stale: false,
    });
  });

  it('still imports when the file date cannot be fetched', async () => {
    const api = createTestApp({ listings: [milk] });
    api.baseline.fileChangedAt = new Error('GitHub API rate limit');

    const res = await api.post('/api/catalogue/import');

    expect(res.status).toBe(200);
    expect((await api.get('/api/catalogue/status')).body).toMatchObject({ fileChangedAt: null, stale: false });
  });

  it('is stale when the file has not changed for 7 days, not after a usual gap of 5', async () => {
    const api = createTestApp({ now: '2026-12-09T07:00:00Z', listings: [milk] });
    api.baseline.fileChangedAt = '2026-12-04T06:00:00Z';
    await api.post('/api/catalogue/import');
    expect((await api.get('/api/catalogue/status')).body.stale).toBe(false);

    api.baseline.fileChangedAt = '2026-12-02T06:00:00Z';
    await api.post('/api/catalogue/import');
    expect((await api.get('/api/catalogue/status')).body.stale).toBe(true);
  });

  it('is stale when there was no import for 2 days', async () => {
    const api = createTestApp({ now: '2026-12-09T07:00:00Z', listings: [milk] });
    api.baseline.fileChangedAt = '2026-12-09T06:00:00Z';
    await api.post('/api/catalogue/import');

    api.clock.advanceDays(1);
    expect((await api.get('/api/catalogue/status')).body.stale).toBe(false);
    api.clock.advanceDays(1);
    expect((await api.get('/api/catalogue/status')).body.stale).toBe(true);
  });

  it('is not stale before the first import', async () => {
    const api = createTestApp();

    expect((await api.get('/api/catalogue/status')).body).toEqual({
      importedAt: null,
      fileChangedAt: null,
      stale: false,
      frozenStores: [],
    });
  });

  it('asks GitHub for the latest commit of the dataset file', async () => {
    const asked: string[] = [];
    const source = new CheckjebonPriceSource({
      download: async () => '[]',
      fetchJson: async (url) => {
        asked.push(url);
        return [{ commit: { committer: { date: '2026-12-09T06:41:12Z' } } }];
      },
    });

    expect(await source.datasetChangedAt()).toBe('2026-12-09T06:41:12Z');
    expect(asked).toEqual([
      'https://api.github.com/repos/supermarkt/checkjebon/commits?path=data/supermarkets.json&per_page=1',
    ]);
  });
});

describe('Frozen Store in the catalogue (#48)', () => {
  it('lists a Store whose catalogue part has not changed for 7 days', async () => {
    const api = createTestApp({ now: '2026-12-01T07:00:00Z', listings: [] });

    await importDaily(api, 8);

    expect((await api.get('/api/catalogue/status')).body.frozenStores).toEqual([
      { store: { code: 'vomar', name: 'Vomar' }, unchangedSince: '2026-12-01T07:00:00.000Z' },
    ]);
  });

  it('does not list a Store unchanged for less than 7 days', async () => {
    const api = createTestApp({ now: '2026-12-01T07:00:00Z', listings: [] });

    await importDaily(api, 6);

    expect((await api.get('/api/catalogue/status')).body.frozenStores).toEqual([]);
  });

  it('starts counting again when any of the Store’s prices change', async () => {
    const api = createTestApp({ now: '2026-12-01T07:00:00Z', listings: [] });
    await importDaily(api, 8);

    api.baseline.listings = [milk, { ...vomarMilk, priceCents: 95 }];
    await api.post('/api/catalogue/import');

    expect((await api.get('/api/catalogue/status')).body.frozenStores).toEqual([]);
    expect((await vomarSearchResult(api)).prices.fetched.at).toBe('2026-12-09T07:00:00.000Z');
  });

  it('dates a frozen Store’s catalogue price by when it last changed', async () => {
    const api = createTestApp({ now: '2026-12-01T07:00:00Z', listings: [] });

    await importDaily(api, 3);

    const vomar = await vomarSearchResult(api);
    expect(vomar.updatedAt).toBe('2026-12-03T07:00:00.000Z');
    expect(vomar.prices.fetched.at).toBe('2026-12-01T07:00:00.000Z');
  });

  it('dates a price fetched live by when it was fetched, even at a frozen Store', async () => {
    const dirkLive = new FakeConnector('dirk', [{ ...milk, priceCents: 99 }]);
    const api = createTestApp({ now: '2026-12-01T07:00:00Z', listings: [milk], connectors: [dirkLive] });
    for (let day = 0; day < 3; day++) {
      await api.post('/api/catalogue/import');
      api.clock.advanceDays(1);
    }
    const { results } = (await api.get('/api/search?q=halfvolle%20melk')).body;
    const id = results.find((l: { store: { code: string } }) => l.store.code === 'dirk').id;

    await api.post('/api/listings/refresh', { listingIds: [id] });

    const after = (await api.get('/api/search?q=halfvolle%20melk')).body.results.find(
      (l: { id: number }) => l.id === id,
    );
    expect(after.prices.fetched).toEqual({ priceCents: 99, at: '2026-12-04T07:00:00.000Z' });
  });
});
