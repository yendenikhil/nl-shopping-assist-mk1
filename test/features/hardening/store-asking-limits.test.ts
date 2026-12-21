import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// #138, ADR-0013: what makes the server ask a Store is limited per Household and per sign-in.

const boter: SourceListing = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });

/** An AH that holds every request until `release()`, like a slow Store. */
class GatedAh extends FakeConnector {
  private gate: (() => void) | undefined;
  private open = false;
  constructor() {
    super('ah', [boter]);
  }
  hold(): void {
    this.open = false;
  }
  release(): void {
    this.open = true;
    this.gate?.();
  }
  override async fetchListings(refs?: Parameters<FakeConnector['fetchListings']>[0]): Promise<SourceListing[]> {
    if (!this.open) await new Promise<void>((resolve) => (this.gate = resolve));
    return super.fetchListings(refs);
  }
}

async function twoHouseholds(ah: FakeConnector) {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const first = createTestApp({ db, listings: [boter], connectors: [ah] });
  await first.refreshCatalogue();
  const second = createTestApp({ db, householdId: 2 });
  for (const api of [first, second]) {
    const [found] = (await api.get('/api/search?q=botergoud')).body.results;
    await api.post('/api/list/items', { listingId: found.id });
  }
  return { first, second };
}

describe('Price check', () => {
  it('runs one at a time per Household: a second one answers 409', async () => {
    const ah = new GatedAh();
    ah.hold();
    const { first } = await twoHouseholds(ah);

    const running = first.post('/api/list/price-check');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await first.post('/api/list/price-check');
    const onTrip = await first.post('/api/trips/1/price-check');
    ah.release();

    expect(second.status).toBe(409);
    expect(onTrip.status).toBe(409);
    expect((await running).status).toBe(200);
    expect((await first.post('/api/list/price-check')).status).toBe(200);
  });

  it('does not stop another Household', async () => {
    const ah = new GatedAh();
    ah.hold();
    const { first, second } = await twoHouseholds(ah);

    const running = first.post('/api/list/price-check');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const other = second.post('/api/list/price-check');
    await new Promise((resolve) => setTimeout(resolve, 10));
    ah.release();

    expect((await other).status).toBe(200);
    expect((await running).status).toBe(200);
  });

  it('is free again after one fails', async () => {
    const ah = new GatedAh();
    ah.release();
    const { first } = await twoHouseholds(ah);
    first.deps.db.close();

    expect((await first.post('/api/list/price-check')).status).toBe(500);
    // The lock was dropped even though the check threw.
    expect((await first.post('/api/list/price-check')).status).toBe(500);
  });
});

describe('Jumbo search', () => {
  const oatly = aListing({ store: 'jumbo', storeListingId: '1PAK', name: 'Oatly Haverdrank', priceCents: 229, sizeText: '1 l' });
  const alpro = aListing({ store: 'jumbo', storeListingId: '2PAK', name: 'Alpro Sojadrink', priceCents: 199, sizeText: '1 l' });
  const search = (api: ReturnType<typeof createTestApp>, q: string) => api.get(`/api/list/autocomplete/jumbo?q=${encodeURIComponent(q)}`);

  it('asks Jumbo at most once every 2 s per sign-in, answering 429 with the local Candidates and when to retry', async () => {
    const jumbo = new FakeConnector('jumbo', [oatly, alpro]);
    const api = createTestApp({ connectors: [jumbo] });

    expect((await search(api, 'oatly')).status).toBe(200);
    api.clock.set(new Date(api.clock.now().getTime() + 1_900));
    const tooSoon = await search(api, 'oatly haver');
    api.clock.set(new Date(api.clock.now().getTime() + 100));
    const later = await search(api, 'alpro');

    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body).toMatchObject({ retryAfterMs: 2_000, candidates: [expect.objectContaining({ name: 'Oatly Haverdrank' })] }); // what the catalogue holds now, not nothing
    expect(jumbo.searches).toEqual(['oatly', 'alpro']); // not asked for 'oatly haver'
    expect(later.status).toBe(200);
    expect(later.body.candidates.map((c: { name: string }) => c.name)).toEqual(['Alpro Sojadrink']);
  });

  it('counts each sign-in on its own', async () => {
    const db = openDatabase(':memory:');
    const jumbo = new FakeConnector('jumbo', [oatly, alpro]);
    const anna = createTestApp({ db, connectors: [jumbo], memberName: 'Anna' });
    const bram = createTestApp({ db, memberName: 'Bram' });

    expect((await search(anna, 'oatly')).status).toBe(200);
    expect((await search(bram, 'alpro')).status).toBe(200);
  });

  it('does not count what is answered from its cache or refused for being too short', async () => {
    const jumbo = new FakeConnector('jumbo', [oatly, alpro]);
    const api = createTestApp({ connectors: [jumbo] });

    expect((await search(api, 'oa')).status).toBe(200);
    expect((await search(api, 'oatly')).status).toBe(200);
    expect((await search(api, 'oatly')).status).toBe(200);
    expect(jumbo.searches).toEqual(['oatly']);
  });
});

describe('Store failure details', () => {
  async function aBrokenAh() {
    const ah = new FakeConnector('ah', [boter]);
    const { first: owner, second: member } = await twoHouseholds(ah);
    ah.failWith = new Error('connect ECONNREFUSED 10.0.0.5:443');
    await owner.post('/api/list/price-check');
    return { owner, member };
  }

  it('show to an Owner', async () => {
    const { owner } = await aBrokenAh();

    expect((await owner.get('/api/connectors')).body.broken).toEqual([
      expect.objectContaining({ store: { code: 'ah', name: 'AH' }, error: expect.stringContaining('ECONNREFUSED') }),
    ]);
  });

  it('show a Member only that the Store is not answering', async () => {
    const { member } = await aBrokenAh();

    const { broken } = (await member.get('/api/connectors')).body;

    expect(broken).toEqual([{ store: { code: 'ah', name: 'AH' }, since: expect.any(String) }]);
    expect(JSON.stringify((await member.post('/api/trips')).body)).not.toContain('ECONNREFUSED');
  });
});
