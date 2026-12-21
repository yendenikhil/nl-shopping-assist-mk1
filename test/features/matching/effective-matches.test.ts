import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Every Household sees the shared automatic Matches overridden by its own pairs (ADR-0011, #126).

const ah = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const jumbo = aListing({ store: 'jumbo', storeListingId: 'j1', name: 'Campina Botergoud Ongezouten Roomboter 250 g', priceCents: 339, sizeText: '250 g' });
const dirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });
const pindakaas350 = aListing({ store: 'jumbo', storeListingId: 'j-350', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' });
const pindakaas650 = aListing({ store: 'dirk', storeListingId: 'd-650', name: 'Calvé Pindakaas', sizeText: '650 g' });

/** Two Households of one Installation: two apps over one database. */
async function twoHouseholds(listings = [ah, jumbo, dirk]) {
  const first = createTestApp({ listings });
  await first.refreshCatalogue();
  first.deps.db.prepare("INSERT INTO households (id, name) VALUES (2, 'Other')").run();
  const second = createTestApp({ db: first.deps.db, householdId: 2 });
  return { first, second };
}

type Api = ReturnType<typeof createTestApp>;

async function idOf(api: Api, q: string, store: string): Promise<number> {
  const { results } = (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body;
  return (results as Array<{ id: number; store: { code: string } }>).find((l) => l.store.code === store)!.id;
}

/** The Products search shows, as the Stores of each group. */
async function groups(api: Api, q: string): Promise<string[][]> {
  const { products } = (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body;
  return (products as Array<{ listings: Array<{ store: { code: string } }> }>).map((p) => p.listings.map((l) => l.store.code).sort()).sort();
}

describe('effective Matches', () => {
  it('a second Household starts from the automatic Matches alone and a hand link of the first does not reach it', async () => {
    // The Catalogue links AH and Jumbo automatically; Dirk's differs.
    const { first, second } = await twoHouseholds([ah, jumbo, aListing({ ...dirk, sizeText: '250 gram', name: 'Campina Botergoud ongezouten boter' })]);
    const before = await groups(second, 'botergoud');
    await first.post('/api/matches/link', { listingId: await idOf(first, 'botergoud', 'dirk'), otherListingId: await idOf(first, 'botergoud', 'ah') });

    expect(await groups(first, 'botergoud')).toEqual([['ah', 'dirk', 'jumbo']]);
    expect(await groups(second, 'botergoud')).toEqual(before);
  });

  it('a second Household\'s decisions do not reach the first', async () => {
    const { first, second } = await twoHouseholds([ah, jumbo]);
    const before = await groups(first, 'botergoud');
    expect(before).toEqual([['ah', 'jumbo']]);
    await second.post('/api/matches/unlink', { listingId: await idOf(second, 'botergoud', 'jumbo') });

    expect(await groups(second, 'botergoud')).toEqual([['ah'], ['jumbo']]);
    expect(await groups(first, 'botergoud')).toEqual(before);
  });

  it('a pending Match is shared: each Household answers it for itself', async () => {
    const { first, second } = await twoHouseholds([pindakaas350, pindakaas650]);
    const [match] = (await first.get('/api/matches/review')).body.matches;
    expect((await second.get('/api/matches/review')).body.total).toBe(1);

    expect((await first.post(`/api/matches/${match.id}/confirm`)).status).toBe(200);

    expect(await groups(first, 'pindakaas')).toEqual([['dirk', 'jumbo']]);
    expect((await first.get('/api/matches/review')).body.total).toBe(0);
    expect(await groups(second, 'pindakaas')).toEqual([['dirk'], ['jumbo']]);
    expect((await second.get('/api/matches/review')).body.total).toBe(1);

    expect((await second.post(`/api/matches/${match.id}/reject`)).status).toBe(200);
    expect(await groups(first, 'pindakaas')).toEqual([['dirk', 'jumbo']]);
    expect((await second.post(`/api/matches/${match.id}/reject`)).status).toBe(409);
  });

  it('compares the Household\'s own Product on its List, not another Household\'s', async () => {
    const { first, second } = await twoHouseholds([pindakaas350, pindakaas650]);
    const [match] = (await first.get('/api/matches/review')).body.matches;
    await first.post(`/api/matches/${match.id}/confirm`);
    const jumboId = await idOf(first, 'pindakaas', 'jumbo');
    await first.post('/api/list/items', { listingId: jumboId });
    await second.post('/api/list/items', { listingId: jumboId });

    const compared = async (api: Api): Promise<string[]> => {
      const trip = (await api.post('/api/trips')).body;
      return trip.items[0].options.map((o: { store: { code: string } }) => o.store.code).sort();
    };
    // Dirk's Listing is compared with Jumbo's only for the Household that linked them.
    expect(await compared(first)).toEqual(['dirk', 'jumbo']);
    expect(await compared(second)).toEqual(['jumbo']);
  });
});
