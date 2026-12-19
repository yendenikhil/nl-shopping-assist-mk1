import { describe, expect, it } from 'vitest';
import { CheckjebonPriceSource } from '../../../src/price-sources/checkjebon/checkjebon-price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { readRecording } from '../../support/recordings.ts';
import { createTestApp } from '../../support/test-app.ts';

/** The real Checkjebon source, reading the recorded dataset instead of downloading it. */
const recordedCheckjebon = () =>
  new CheckjebonPriceSource({ download: async () => readRecording('checkjebon-sample.json') });

describe('Baseline catalogue import', () => {
  it('creates one Listing per Store entry of the recorded dataset', async () => {
    const api = createTestApp({ baseline: recordedCheckjebon() });

    const res = await api.post('/api/catalogue/import');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ listings: 144, created: 144, updated: 0 });
  });

  it("adds no Listings from the dataset's Lidl part", async () => {
    const api = createTestApp({ baseline: recordedCheckjebon() });
    await api.post('/api/catalogue/import');

    // "Campina halfv. melk" is Lidl's in the recording.
    const res = await api.get('/api/search?q=campina%20halfv%20melk');

    expect(res.body.results.filter((l: { store: { code: string } }) => l.store.code === 'lidl')).toEqual([]);
  });

  it('makes imported Listings findable with Store, name, price and raw size string', async () => {
    const api = createTestApp({ baseline: recordedCheckjebon() });
    await api.post('/api/catalogue/import');

    const res = await api.get('/api/search?q=campina%20botergoud%20gezouten');

    expect(res.body.results).toContainEqual(
      expect.objectContaining({
        store: { code: 'ah', name: 'AH' },
        name: 'Campina Botergoud gezouten roomboter',
        priceCents: 475,
        sizeText: '250 g',
        url: 'https://www.ah.nl/producten/product/wi138503/campina-botergoud-gezouten-roomboter',
      }),
    );
    expect(res.body.results).toContainEqual(
      expect.objectContaining({ store: { code: 'jumbo', name: 'Jumbo' }, priceCents: 339, sizeText: '' }),
    );
    expect(res.body.results).toContainEqual(
      expect.objectContaining({ store: { code: 'dirk', name: 'Dirk' }, name: 'Campina Botergoud gezouten' }),
    );
  });

  it('creates no duplicates when re-run', async () => {
    const api = createTestApp({ baseline: recordedCheckjebon() });
    await api.post('/api/catalogue/import');
    const before = await api.get('/api/search?q=coca%20cola%20zero');

    const rerun = await api.post('/api/catalogue/import');
    const after = await api.get('/api/search?q=coca%20cola%20zero');

    expect(rerun.body).toEqual({ listings: 144, created: 0, updated: 144 });
    expect(after.body.results).toHaveLength(before.body.results.length);
  });

  it('updates an existing Listing with the latest price, size and the import time', async () => {
    const api = createTestApp({
      now: '2026-12-08T06:30:00Z',
      listings: [aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' })],
    });
    await api.post('/api/catalogue/import');

    api.clock.set('2026-12-09T06:30:00Z');
    api.baseline.listings = [
      aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 329, sizeText: '250 gram' }),
    ];
    await api.post('/api/catalogue/import');

    const res = await api.get('/api/search?q=botergoud');
    expect(res.body.results).toEqual([
      expect.objectContaining({ priceCents: 329, sizeText: '250 gram', updatedAt: '2026-12-09T06:30:00.000Z' }),
    ]);
  });

  it('keeps the same product at different Stores as separate Listings', async () => {
    const api = createTestApp({
      listings: [
        aListing({ store: 'ah', storeListingId: '42', name: 'Campina Halfvolle melk' }),
        aListing({ store: 'dirk', storeListingId: '42', name: 'Campina Halfvolle melk' }),
      ],
    });

    const res = await api.post('/api/catalogue/import');

    expect(res.body).toEqual({ listings: 2, created: 2, updated: 0 });
  });

  it('reports a failed download and leaves existing Listings intact', async () => {
    const api = createTestApp({ listings: [aListing({ name: 'Campina Halfvolle melk', priceCents: 149 })] });
    await api.post('/api/catalogue/import');

    api.baseline.failWith = new Error('network down');
    const res = await api.post('/api/catalogue/import');

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'Baseline catalogue import failed: network down' });
    const search = await api.get('/api/search?q=halfvolle');
    expect(search.body.results).toEqual([expect.objectContaining({ priceCents: 149 })]);
  });
});
