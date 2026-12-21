import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Every decision the shopper makes is also written as the Household's pairs of Store product ids (#125).
// Nothing the shopper sees changes yet.

const pindakaas350 = aListing({ store: 'jumbo', storeListingId: 'j-350', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' });
const pindakaas650 = aListing({ store: 'dirk', storeListingId: 'd-650', name: 'Calvé Pindakaas', sizeText: '650 g' });
const ah = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const jumbo = aListing({ store: 'jumbo', storeListingId: 'j1', name: 'Campina Botergoud Ongezouten Roomboter 250 g', priceCents: 339, sizeText: '250 g' });
const dirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });

async function app(listings: SourceListing[]) {
  const api = createTestApp({ listings });
  await api.refreshCatalogue();
  const pairs = (household = 1) =>
    api.deps.db
      .prepare(`SELECT store_a || ':' || id_a AS a, store_b || ':' || id_b AS b, same FROM household_pairs WHERE household_id = ? ORDER BY a, b`)
      .all(household)
      .map((r) => ({ ...r }));
  const idOf = async (q: string, store: string) => {
    const { results } = (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body;
    return (results as Array<{ id: number; store: { code: string } }>).find((l) => l.store.code === store)!.id;
  };
  return { api, pairs, idOf };
}

describe('Household pairs', () => {
  it('confirming a Match records "same" for the Household', async () => {
    const { api, pairs } = await app([pindakaas350, pindakaas650]);
    const [match] = (await api.get('/api/matches/review')).body.matches;
    await api.post(`/api/matches/${match.id}/confirm`);
    expect(pairs()).toEqual([{ a: 'dirk:d-650', b: 'jumbo:j-350', same: 1 }]);
  });

  it('rejecting a Match records "not same"', async () => {
    const { api, pairs } = await app([pindakaas350, pindakaas650]);
    const [match] = (await api.get('/api/matches/review')).body.matches;
    await api.post(`/api/matches/${match.id}/reject`);
    expect(pairs()).toEqual([{ a: 'dirk:d-650', b: 'jumbo:j-350', same: 0 }]);
  });

  it('linking records "same" between the Listing and every Listing of the other Product', async () => {
    const { api, pairs, idOf } = await app([ah, jumbo, dirk]);
    await api.post('/api/matches/link', { listingId: await idOf('botergoud', 'dirk'), otherListingId: await idOf('botergoud', 'ah') });
    expect(pairs()).toEqual([
      { a: 'ah:wi60374', b: 'dirk:18278', same: 1 },
      { a: 'dirk:18278', b: 'jumbo:j1', same: 1 },
    ]);
  });

  it('unlinking records "not same" against every Listing left on the Product, and wins over an earlier "same"', async () => {
    const { api, pairs, idOf } = await app([ah, jumbo, dirk]);
    await api.post('/api/matches/link', { listingId: await idOf('botergoud', 'dirk'), otherListingId: await idOf('botergoud', 'ah') });
    await api.post('/api/matches/unlink', { listingId: await idOf('botergoud', 'dirk') });
    expect(pairs()).toEqual([
      { a: 'ah:wi60374', b: 'dirk:18278', same: 0 },
      { a: 'dirk:18278', b: 'jumbo:j1', same: 0 },
    ]);
  });

  it('are the Household\'s own: another Household has none', async () => {
    const { api, pairs, idOf } = await app([ah, jumbo, dirk]);
    api.deps.db.prepare("INSERT INTO households (id, name) VALUES (2, 'Other')").run();
    await api.post('/api/matches/link', { listingId: await idOf('botergoud', 'dirk'), otherListingId: await idOf('botergoud', 'ah') });
    expect(pairs(2)).toEqual([]);
  });
});
