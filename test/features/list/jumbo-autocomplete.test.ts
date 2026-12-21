import { describe, expect, it } from 'vitest';
import { readRecording } from '../../support/recordings.ts';
import { fakeJumbo } from '../../support/fake-jumbo.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The live Jumbo search behind autocomplete (#82): the page asks it after a pause in typing and
// adds what it answers to the local Candidates.

const atJumbo = (storeListingId: string, name: string, priceCents = 199, sizeText = '1 l') =>
  aListing({ store: 'jumbo', storeListingId, name, priceCents, sizeText });

type TestApp = ReturnType<typeof createTestApp>;
type Candidate = {
  id: number;
  name: string;
  priceCents: number;
  previouslyAdded: boolean;
  store: { code: string };
  packSize: { text: string } | null;
  listings: Array<{ id: number; store: { code: string }; storeListingId: string; priceCents: number }>;
};

async function ask(api: TestApp, path: string, q: string): Promise<Candidate[]> {
  const res = await api.get(`${path}?q=${encodeURIComponent(q)}`);
  expect(res.status).toBe(200);
  return res.body.candidates;
}
const local = (api: TestApp, q: string) => ask(api, '/api/list/autocomplete', q);
const fromJumbo = (api: TestApp, q: string) => ask(api, '/api/list/autocomplete/jumbo', q);
const names = (candidates: Candidate[]) => candidates.map((c) => c.name);

describe('Autocomplete asks Jumbo', () => {
  it('finds Jumbo products on an install with no Jumbo Listings, ready to add to the List', async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'Oatly Haverdrank', 229)]);
    const api = createTestApp({ connectors: [jumbo] });
    expect(await local(api, 'oatly')).toEqual([]);

    const found = await fromJumbo(api, 'oatly');

    expect(found).toEqual([
      expect.objectContaining({ name: 'Oatly Haverdrank', priceCents: 229, store: expect.objectContaining({ code: 'jumbo' }) }),
    ]);
    expect(found[0]!.packSize?.text).toBe('1 l');
    expect((await api.post('/api/list/items', { listingId: found[0]!.id })).status).toBe(201);
    expect(names(await local(api, 'oatly'))).toEqual(['Oatly Haverdrank']);
  });

  it('stores a product once, matched to its Product and sold now', async () => {
    const atAh = aListing({ store: 'ah', name: 'Oatly Haverdrank', priceCents: 249, sizeText: '1 l' });
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'Oatly Haverdrank', 229)]);
    const api = createTestApp({ connectors: [jumbo], listings: [atAh] });
    await api.refreshCatalogue();
    const [shown] = await local(api, 'oatly');

    const [found] = await fromJumbo(api, 'oatly');
    api.clock.advanceDays(1);
    await fromJumbo(api, 'oatly');

    const results = (await api.get('/api/search?q=oatly')).body.results;
    expect(results.map((l: { store: { code: string } }) => l.store.code).sort()).toEqual(['ah', 'jumbo']);
    const [both] = await local(api, 'oatly');
    expect(both!.listings.map((l) => l.store.code)).toEqual(['jumbo', 'ah']);
    // Adding the row that was on show before takes the Jumbo price into the comparison.
    await api.post('/api/list/items', { listingId: shown!.id });
    expect((await api.get('/api/list')).body.items[0].comparison.best.store.code).toBe('jumbo');
    expect(found!.listings.map((l) => l.store.code)).toEqual(['jumbo']);
  });

  it("takes Jumbo's current price for a Listing it already knows", async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'Oatly Haverdrank', 209)]);
    const api = createTestApp({ connectors: [jumbo], listings: [atJumbo('1PAK', 'Oatly Haverdrank', 229)], now: '2026-12-07T09:00:00Z' });
    await api.refreshCatalogue();
    api.clock.advanceDays(1);

    await fromJumbo(api, 'oatly');

    const [candidate] = await local(api, 'oatly');
    expect(candidate).toMatchObject({ priceCents: 209 });
    expect((await api.get(`/api/listings/${candidate!.id}/price-history`)).body.points).toEqual([
      { date: '2026-12-07', priceCents: 229 },
      { date: '2026-12-08', priceCents: 209 },
    ]);
  });

  // Its range is never listed, so only a refresh of Jumbo's own can say a Listing is no longer sold.
  it('counts what it found as sold while Jumbo has never been refreshed, whatever other Stores are', async () => {
    const atAh = aListing({ store: 'ah', name: 'Alpro Sojadrank', priceCents: 249, sizeText: '1 l' });
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'Oatly Haverdrank'), atJumbo('2PAK', 'Alpro Sojadrank')]);
    const api = createTestApp({ connectors: [jumbo], listings: [atAh] });
    const [oatly] = await fromJumbo(api, 'oatly');
    await api.post('/api/list/items', { listingId: oatly!.id });

    api.clock.advanceDays(7);
    await api.refreshCatalogue();
    await fromJumbo(api, 'alpro');

    expect((await api.get('/api/list')).body.items[0].comparison.best.store.code).toBe('jumbo');
  });

  it('asks nothing for a very short search text', async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'AH Ei')]);
    const api = createTestApp({ connectors: [jumbo] });

    for (const q of ['', 'e', 'ei', '  ei  ']) expect(await fromJumbo(api, q)).toEqual([]);

    expect(jumbo.searches).toEqual([]);
  });

  it('does not ask again for the same search text shortly after, and answers the same', async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'Oatly Haverdrank')]);
    const api = createTestApp({ connectors: [jumbo] });
    // Both of these before anything is stored, as two phones typing at once.
    const [first, second] = await Promise.all([fromJumbo(api, 'oatly'), fromJumbo(api, 'Oatly ')]);
    api.clock.set('2026-12-08T09:05:00Z');
    const local1 = await local(api, 'oatly');
    const later = await fromJumbo(api, 'OATLY');

    expect(jumbo.searches).toEqual(['oatly']);
    expect(names(first)).toEqual(['Oatly Haverdrank']);
    expect(second).toEqual(first);
    // By now the local search shows it, so Jumbo adds nothing to it.
    expect(names(local1)).toEqual(['Oatly Haverdrank']);
    expect(later).toEqual([]);
  });

  it('asks Jumbo again for the same search text once it is not recent', async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('1PAK', 'Oatly Haverdrank')]);
    const api = createTestApp({ connectors: [jumbo] });
    await fromJumbo(api, 'oatly');

    api.clock.set('2026-12-08T09:11:00Z');
    await fromJumbo(api, 'oatly');

    expect(jumbo.searches).toEqual(['oatly', 'oatly']);
  });

  it('answers the local Candidates without asking Jumbo', async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('2PAK', 'Oatly Barista')]);
    const api = createTestApp({ connectors: [jumbo], listings: [atJumbo('1PAK', 'Oatly Haverdrank')] });
    await api.refreshCatalogue();

    expect(names(await local(api, 'oatly'))).toEqual(['Oatly Haverdrank']);
    expect(jumbo.searches).toEqual([]);
  });

  it('adds nothing when Jumbo fails, and says its Connector is broken until it answers again', async () => {
    const jumbo = new FakeConnector('jumbo', [atJumbo('2PAK', 'Oatly Barista')]);
    const api = createTestApp({ connectors: [jumbo], listings: [atJumbo('1PAK', 'Oatly Haverdrank')] });
    await api.refreshCatalogue();
    const broken = async () => (await api.get('/api/connectors')).body.broken.map((b: { store: { code: string } }) => b.store.code);
    jumbo.failWith = new Error('Jumbo: HTTP 500');

    expect(await fromJumbo(api, 'oatly')).toEqual([]);
    expect(names(await local(api, 'oatly'))).toEqual(['Oatly Haverdrank']);
    expect(await broken()).toEqual(['jumbo']);
    // The same search text is not asked again shortly after a failure either.
    expect(await fromJumbo(api, 'oatly')).toEqual([]);
    expect(jumbo.searches).toEqual(['oatly']);

    jumbo.failWith = undefined;
    api.clock.set(new Date(api.clock.now().getTime() + 2_000));
    expect(names(await fromJumbo(api, 'barista'))).toEqual(['Oatly Barista']);
    expect(await broken()).toEqual([]);
  });

  it('leaves Jumbo alone once it blocks us, until its daily health check succeeds', async () => {
    let blocking = true;
    const { connector, sent } = fakeJumbo(() =>
      blocking ? new Response('Access Denied', { status: 403 }) : new Response(readRecording('jumbo-search.json')),
    );
    const api = createTestApp({ connectors: [connector] });

    expect(await fromJumbo(api, 'oatly')).toEqual([]);
    blocking = false;
    api.clock.set('2026-12-08T09:59:00Z');
    expect(await fromJumbo(api, 'barista')).toEqual([]);
    expect(sent).toHaveLength(1);

    // The daily health check succeeds: the Block lifts and the next search is asked of Jumbo again.
    api.clock.set('2026-12-09T09:00:00Z');
    expect((await api.checkHealth()).body.connectors).toEqual([expect.objectContaining({ store: 'jumbo', ok: true })]);
    const askedByCheck = sent.length;
    await fromJumbo(api, 'barista');
    expect(sent.length).toBeGreaterThan(askedByCheck);
    expect(sent.at(-1)!.query).toContain('searchProducts');
  });

  it('adds at most 8, the products it did not know before ones the local search left out', async () => {
    const known = Array.from({ length: 10 }, (_, i) => atJumbo(`${i + 1}PAK`, `Oatly smaak ${i + 1}`));
    const unknown = Array.from({ length: 3 }, (_, i) => atJumbo(`${i + 100}PAK`, `Oatly nieuwe smaak ${i + 1}`));
    const jumbo = new FakeConnector('jumbo', [...known, ...unknown]);
    const api = createTestApp({ connectors: [jumbo], listings: known });
    await api.refreshCatalogue();
    const shown = await local(api, 'oatly');
    expect(shown).toHaveLength(8);

    const found = await fromJumbo(api, 'oatly');

    expect(names(found).slice(0, 3)).toEqual(['Oatly nieuwe smaak 1', 'Oatly nieuwe smaak 2', 'Oatly nieuwe smaak 3']);
    expect(found).toHaveLength(5);
    expect(names(found).filter((name) => names(shown).includes(name))).toEqual([]);

    api.clock.set(new Date(api.clock.now().getTime() + 2_000));
    jumbo.listings = Array.from({ length: 12 }, (_, i) => atJumbo(`${i + 200}PAK`, `Barista editie ${i + 1}`));
    expect(await fromJumbo(api, 'barista')).toHaveLength(8);
  });
});
