import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const butter = (priceCents: number) =>
  aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents });

/** Imports the Baseline catalogue, then returns the Price history of the one Listing found by `query`. */
async function priceHistoryOf(api: ReturnType<typeof createTestApp>, query: string) {
  const search = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [listing] = search.body.results;
  return api.get(`/api/listings/${listing.id}/price-history`);
}

describe('Price history from the Baseline catalogue import', () => {
  it('records one Price history point per import day', async () => {
    const api = createTestApp({ now: '2026-12-08T06:30:00Z', listings: [butter(355)] });
    await api.post('/api/catalogue/import');

    api.clock.advanceDays(1);
    api.baseline.listings = [butter(329)];
    await api.post('/api/catalogue/import');

    const res = await priceHistoryOf(api, 'botergoud');
    expect(res.status).toBe(200);
    expect(res.body.points).toEqual([
      { date: '2026-12-08', priceCents: 355 },
      { date: '2026-12-09', priceCents: 329 },
    ]);
  });

  it('keeps one point when the import runs twice on the same day', async () => {
    const api = createTestApp({ now: '2026-12-08T06:30:00Z', listings: [butter(355)] });
    await api.post('/api/catalogue/import');

    api.clock.set('2026-12-08T21:00:00Z'); // 22:00 in Amsterdam, still the same day
    await api.post('/api/catalogue/import');

    const res = await priceHistoryOf(api, 'botergoud');
    expect(res.body.points).toEqual([{ date: '2026-12-08', priceCents: 355 }]);
  });

  it('counts the day in Amsterdam, not UTC', async () => {
    const api = createTestApp({ now: '2026-12-08T22:30:00Z', listings: [butter(355)] }); // 23:30 in Amsterdam
    await api.post('/api/catalogue/import');

    api.clock.set('2026-12-08T23:30:00Z'); // 00:30 on the 9th in Amsterdam
    await api.post('/api/catalogue/import');

    const res = await priceHistoryOf(api, 'botergoud');
    expect(res.body.points.map((p: { date: string }) => p.date)).toEqual(['2026-12-08', '2026-12-09']);
  });

  it('adds no point and keeps the last price when the download fails', async () => {
    const api = createTestApp({ now: '2026-12-08T06:30:00Z', listings: [butter(355)] });
    await api.post('/api/catalogue/import');

    api.clock.advanceDays(1);
    api.baseline.failWith = new Error('network down');
    const failed = await api.post('/api/catalogue/import');

    expect(failed.status).toBe(502);
    const res = await priceHistoryOf(api, 'botergoud');
    expect(res.body.points).toEqual([{ date: '2026-12-08', priceCents: 355 }]);
    const search = await api.get('/api/search?q=botergoud');
    expect(search.body.results).toEqual([
      expect.objectContaining({ priceCents: 355, updatedAt: '2026-12-08T06:30:00.000Z' }),
    ]);
  });
});
