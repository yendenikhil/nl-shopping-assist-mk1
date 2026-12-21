import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { startFakeNtfy } from '../../support/fake-ntfy.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0011: settings, Watches and Offer alerts are a Household's own. Seams: the HTTP API
// (settings, List, Offers on the List) and the daily Offer fetch command with a fake ntfy server.

const boter = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const boterOffer = anOffer(boter, { mechanism: { kind: 'straight_price', priceCents: 199 }, description: 'voor 1.99' });
const melkOffer = anOffer(melk, { mechanism: { kind: 'straight_price', priceCents: 99 }, description: 'voor 0.99' });

type Api = ReturnType<typeof createTestApp>;

let ntfyOne: Awaited<ReturnType<typeof startFakeNtfy>>;
let ntfyTwo: Awaited<ReturnType<typeof startFakeNtfy>>;
beforeEach(async () => {
  ntfyOne = await startFakeNtfy();
  ntfyTwo = await startFakeNtfy();
});
afterEach(async () => {
  await ntfyOne.close();
  await ntfyTwo.close();
});

async function twoHouseholds() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const ah = new FakeConnector('ah', [boter, melk], [boterOffer, melkOffer]);
  const first = createTestApp({ db, listings: [boter, melk], connectors: [ah] });
  await first.refreshCatalogue();
  const second = createTestApp({ db, householdId: 2, connectors: [ah] });
  return { first, second };
}

async function addToList(api: Api, query: string): Promise<void> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  await api.post('/api/list/items', { listingId: found.id });
}

describe('Households and settings', () => {
  it('keep their own settings, each starting from the defaults', async () => {
    const { first, second } = await twoHouseholds();
    await first.patch('/api/settings', { storeCap: 2, homeBranches: { dirk: 'Sierplein' }, ntfyTopic: 'one' });

    expect((await first.get('/api/settings')).body).toMatchObject({ storeCap: 2, homeBranches: { dirk: 'Sierplein' }, ntfyTopic: 'one' });
    expect((await second.get('/api/settings')).body).toMatchObject({ storeCap: 3, homeBranches: {}, ntfyTopic: '' });

    await second.patch('/api/settings', { storeCap: 4 });
    expect((await first.get('/api/settings')).body.storeCap).toBe(2);
    expect((await second.get('/api/settings')).body.storeCap).toBe(4);
  });
});

describe('Households and Watches', () => {
  it('watch only what is on their own List', async () => {
    const { first, second } = await twoHouseholds();
    await addToList(first, 'botergoud');
    await addToList(second, 'halfvolle');
    await first.fetchOffers();

    const names = async (api: Api) => ((await api.get('/api/watches')).body.watches as Array<{ name: string }>).map((w) => w.name);
    expect(await names(first)).toEqual(['Campina Botergoud gezouten']);
    expect(await names(second)).toEqual(['Campina Halfvolle melk']);
    expect((await first.get('/api/watches/on-offer')).body.products).toHaveLength(1);
    expect((await second.get('/api/watches/on-offer')).body.products).toHaveLength(1);
  });

  it('get Offer alerts at their own ntfy topic, each Offer pushed once per Household', async () => {
    const { first, second } = await twoHouseholds();
    await first.patch('/api/settings', { ntfyServerUrl: ntfyOne.url, ntfyTopic: 'one' });
    await second.patch('/api/settings', { ntfyServerUrl: ntfyTwo.url, ntfyTopic: 'two' });
    await addToList(first, 'botergoud');
    await addToList(second, 'botergoud');
    await addToList(second, 'halfvolle');

    await first.fetchOffers();

    expect(ntfyOne.published).toHaveLength(1);
    expect(ntfyOne.published[0]!.message).toContain('Botergoud');
    expect(ntfyOne.published[0]!.message).not.toContain('melk');
    expect(ntfyTwo.published).toHaveLength(1);
    expect(ntfyTwo.published[0]!.message).toContain('Botergoud');
    expect(ntfyTwo.published[0]!.message).toContain('melk');

    await first.fetchOffers();
    expect(ntfyOne.published).toHaveLength(1);
    expect(ntfyTwo.published).toHaveLength(1);
  });
});
