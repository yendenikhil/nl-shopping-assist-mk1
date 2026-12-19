import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const pindakaas350 = aListing({ store: 'jumbo', storeListingId: 'j-350', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' });
const pindakaas650 = aListing({ store: 'dirk', storeListingId: 'd-650', name: 'Calvé Pindakaas', sizeText: '650 g' });

async function importedApp(listings: SourceListing[]) {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

describe('Match review queue', () => {
  it('queues a candidate Match that differs in Pack size, with the difference', async () => {
    const api = await importedApp([pindakaas350, pindakaas650]);

    const res = await api.get('/api/matches/review');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.matches).toEqual([
      expect.objectContaining({
        listing: expect.objectContaining({ name: 'Calvé Pindakaas' }),
        candidate: { productId: expect.any(Number), listings: [expect.objectContaining({ name: 'Calvé Pindakaas 350 g' })] },
        differences: [expect.objectContaining({ kind: 'packSize' })],
        onList: false,
      }),
    ]);
  });

  it('confirming a pair makes it one Product, and it stays one after a later import', async () => {
    const api = await importedApp([pindakaas350, pindakaas650]);
    const [match] = (await api.get('/api/matches/review')).body.matches;

    const confirmed = await api.post(`/api/matches/${match.id}/confirm`);

    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toEqual(expect.objectContaining({ id: match.id, status: 'confirmed' }));
    expect(await storesPerProduct(api)).toEqual([['dirk', 'jumbo']]);
    expect((await api.get('/api/matches/review')).body).toEqual(expect.objectContaining({ total: 0, matches: [] }));

    api.clock.advanceDays(1);
    await api.post('/api/catalogue/import');
    expect(await storesPerProduct(api)).toEqual([['dirk', 'jumbo']]);
    expect((await api.get('/api/matches/review')).body.total).toBe(0);
  });

  it('rejecting a pair keeps the Products apart and never queues the pair again, even after later imports', async () => {
    const api = await importedApp([pindakaas350, pindakaas650]);
    const [match] = (await api.get('/api/matches/review')).body.matches;

    const rejected = await api.post(`/api/matches/${match.id}/reject`);

    expect(rejected.status).toBe(200);
    expect(rejected.body).toEqual(expect.objectContaining({ id: match.id, status: 'rejected' }));
    expect((await api.get('/api/matches/review')).body.total).toBe(0);

    api.clock.advanceDays(1);
    api.baseline.listings = [
      { ...pindakaas350, priceCents: pindakaas350.priceCents + 10 },
      { ...pindakaas650, name: 'Calvé Pindakaas original' },
      aListing({ store: 'vomar', storeListingId: 'l-650', name: 'Calvé Pindakaas', sizeText: '650 g' }),
    ];
    await api.post('/api/catalogue/import');

    const queue = (await api.get('/api/matches/review')).body.matches as Array<{
      listing: { id: number };
      candidate: { productId: number };
    }>;
    const askedAgain = queue.filter(
      (m) => m.listing.id === match.listing.id && m.candidate.productId === match.candidate.productId,
    );
    expect(askedAgain).toEqual([]);
    expect(await storesPerProduct(api)).toContainEqual(['jumbo']);
  });

  it('answers each pair once: a decided Match cannot be decided again', async () => {
    const api = await importedApp([pindakaas350, pindakaas650]);
    const [match] = (await api.get('/api/matches/review')).body.matches;
    await api.post(`/api/matches/${match.id}/reject`);

    expect((await api.post(`/api/matches/${match.id}/confirm`)).status).toBe(409);
    expect((await api.post(`/api/matches/${match.id}/reject`)).status).toBe(409);
    expect((await api.post('/api/matches/9999/confirm')).status).toBe(404);
  });

  it('drops a pair once the candidate Product has a Listing at that Store, keeping one Listing per Store', async () => {
    const api = await importedApp([pindakaas350, pindakaas650]);
    const [match] = (await api.get('/api/matches/review')).body.matches;

    api.clock.advanceDays(1);
    api.baseline.listings = [
      pindakaas350,
      pindakaas650,
      aListing({ store: 'dirk', storeListingId: 'd-350', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' }),
    ];
    await api.post('/api/catalogue/import');

    expect((await api.get('/api/matches/review')).body.total).toBe(0);
    expect((await api.post(`/api/matches/${match.id}/confirm`)).status).toBe(409);
    expect((await storesPerProduct(api)).sort()).toEqual([['dirk'], ['dirk', 'jumbo']]);
  });

  it('pages the queue with Matches for Products on the List first', async () => {
    const api = await importedApp([
      pindakaas350,
      pindakaas650,
      aListing({ store: 'ah', storeListingId: 'ah-melk', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
      aListing({ store: 'jumbo', storeListingId: 'j-melk', name: 'Campina Biologische Halfvolle Melk 1L', sizeText: '1 L' }),
    ]);
    const before = (await api.get('/api/matches/review')).body;
    expect(before.total).toBe(2);
    const last = before.matches[1];
    await api.post('/api/list/items', { listingId: last.listing.id });

    const first = (await api.get('/api/matches/review?limit=1')).body;
    const second = (await api.get('/api/matches/review?limit=1&offset=1')).body;

    expect(first).toEqual(expect.objectContaining({ total: 2, limit: 1, offset: 0 }));
    expect(first.matches.map((m: { id: number; onList: boolean }) => [m.id, m.onList])).toEqual([[last.id, true]]);
    expect(second.matches.map((m: { id: number; onList: boolean }) => [m.id, m.onList])).toEqual([[before.matches[0].id, false]]);
    expect((await api.get('/api/matches/review?limit=0')).status).toBe(400);
  });
});

/** The Stores of each Product group a search for the pindakaas finds. */
async function storesPerProduct(api: Awaited<ReturnType<typeof importedApp>>) {
  const res = await api.get('/api/search?q=calve%20pindakaas');
  return (res.body.products as Array<{ listings: Array<{ store: { code: string } }> }>).map((g) =>
    g.listings.map((l) => l.store.code).sort(),
  );
}
