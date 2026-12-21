// Seam 2: the Dirk Connector over recorded real responses. The transport is a fake fetch, so no
// request leaves the machine; the injected clock shows how far apart requests would be.
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.ts';
import { DirkConnector } from '../../src/price-sources/dirk/dirk-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { StoreBlockedError, StoreNetworkError } from '../../src/price-sources/price-source.ts';
import { dirkRefs, fakeDirk, fakeDirkRange, recordedDirkRange } from '../support/fake-dirk.ts';
import { readRecording } from '../support/recordings.ts';
import { USER_AGENT } from '../../src/price-sources/user-agent.ts';

describe('Dirk Connector', () => {
  it("asks the web gateway for the products, priced with the website's store id 66", async () => {
    const { connector, sent } = fakeDirk();

    const listings = await connector.fetchListings(dirkRefs('59498', '93179'));

    expect(listings.map((l) => l.storeListingId)).toEqual(['59498', '93179']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://web-gateway.dirk.nl/graphql' });
    expect(sent[0]!.variables).toEqual({ storeId: 66, productIds: [59498, 93179] });
  });

  it('fetches the Offers for the Listings it just fetched without asking Dirk again', async () => {
    const { connector, sent } = fakeDirk();

    await connector.fetchListings(dirkRefs('59498', '93179'));
    const offers = await connector.fetchOffers(dirkRefs('59498', '93179'));

    expect(offers.map((o) => o.listing.storeListingId)).toEqual(['59498']);
    expect(sent).toHaveLength(1);
  });

  it('declares a batch of 50 for a Price check, and fetches exactly the refs of one batch in one request', async () => {
    const { connector, sent } = fakeDirk();
    const batch = Array.from({ length: connector.batchSize }, (_, i) => i + 1);

    await connector.fetchListings(dirkRefs(...batch.map(String)));

    expect(connector.batchSize).toBe(50);
    expect(sent.map((r) => r.variables.productIds)).toEqual([batch]);
  });

  it('asks for at most 50 products per request, at least 1 second apart', async () => {
    const { connector, sent } = fakeDirk();

    await connector.fetchListings(dirkRefs(...Array.from({ length: 120 }, (_, i) => String(i + 1))));

    expect(sent.map((r) => (r.variables.productIds as number[]).length)).toEqual([50, 50, 20]);
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.at - sent[i - 1]!.at).toBeGreaterThanOrEqual(1000);
  });

  it("ignores other Stores' refs and ids that are not Dirk's, and asks nothing without refs", async () => {
    const { connector, sent } = fakeDirk();

    expect(await connector.fetchListings([{ store: 'ah', storeListingId: 'wi3834' }])).toEqual([]);
    expect(await connector.fetchListings(dirkRefs('retired:12'))).toEqual([]);
    expect(await connector.fetchOffers()).toEqual([]);
    expect(await connector.fetchListings()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("searches Dirk's products", async () => {
    const { connector, sent } = fakeDirk();

    const results = await connector.search('roomboter');

    expect(results.map((l) => l.storeListingId)).toContain('93179');
    expect(sent[0]!.variables).toMatchObject({ search: 'roomboter', storeId: 66 });
  });

  it('reports itself healthy when a known product has a price', async () => {
    const { connector } = fakeDirk();
    expect(await connector.healthCheck()).toEqual({ ok: true });
  });

  it('fails with the HTTP status when Dirk refuses', async () => {
    const clock = new FakeClock('2026-12-08T07:30:00Z');
    const fetch = async () => new Response('gone', { status: 503 });
    const connector = new DirkConnector({
      http: new PoliteHttp({ fetch, clock, sleep: async (ms) => clock.set(new Date(clock.now().getTime() + ms)) }),
    });
    await expect(connector.fetchListings(dirkRefs('59498'))).rejects.toThrow(/503/);
    expect(await connector.healthCheck()).toEqual({ ok: false, error: expect.stringMatching(/503/) });
  });
});

describe("Dirk Connector, Dirk's whole range", () => {
  it('reads the products sitemap, then prices every product id in it and every known one, once each', async () => {
    const { connector, sent } = fakeDirkRange();

    const listings = await connector.fetchRange(dirkRefs('1473', '6', '999999', 'retired:12'));

    expect(sent.map((r) => [r.url, r.productIds])).toEqual([
      ['https://www.dirk.nl/products-sitemap.xml', undefined],
      ['https://web-gateway.dirk.nl/graphql', [6, 9, 10, 11, 15, 461, 1473, 999999]],
    ]);
    expect(listings.map((l) => l.storeListingId)).toEqual(['6', '1473']);
  });

  it('asks for at most 50 prices per request, one request at a time, at least 1 second apart, naming this app', async () => {
    const { connector, sent } = fakeDirkRange();

    await connector.fetchRange(dirkRefs(...Array.from({ length: 100 }, (_, i) => String(1000 + i))));

    expect(sent.map((r) => r.productIds?.length)).toEqual([undefined, 50, 50, 6]);
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.at - sent[i - 1]!.at).toBeGreaterThanOrEqual(1000);
    expect(sent[0]!.headers).toEqual({ accept: 'application/xml', 'user-agent': USER_AGENT });
    for (const request of sent.slice(1)) {
      expect(request.headers).toEqual({
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': USER_AGENT,
      });
    }
  });

  const blockPage = () => new Response(readRecording('ah-blocked-403.html'), { status: 200 });
  const failures = [
    { what: '403', kind: StoreBlockedError, answer: () => new Response('Access denied', { status: 403 }) },
    { what: '429', kind: StoreBlockedError, answer: () => new Response('slow down', { status: 429 }) },
    { what: 'a block page with status 200', kind: StoreBlockedError, answer: blockPage },
    { what: 'a block page with status 503', kind: StoreBlockedError, answer: () => new Response(readRecording('ah-blocked-403.html'), { status: 503 }) },
    { what: '503', kind: StoreNetworkError, answer: () => new Response('down', { status: 503 }) },
    {
      what: 'no answer at all',
      kind: StoreNetworkError,
      answer: (): Response => {
        throw new TypeError('fetch failed');
      },
    },
  ];

  it.each(failures)('rejects with $kind.name when the sitemap gets $what, asking no prices', async ({ kind, answer }) => {
    const { connector, sent } = fakeDirkRange(answer);

    await expect(connector.fetchRange([])).rejects.toBeInstanceOf(kind);
    expect(sent).toHaveLength(1);
  });

  it.each(failures)('rejects with $kind.name when a price request gets $what', async ({ kind, answer }) => {
    const { connector } = fakeDirkRange((request) => (request.productIds ? answer() : recordedDirkRange(request)));

    await expect(connector.fetchRange([])).rejects.toBeInstanceOf(kind);
  });

  it('rejects as blocked a price answer that holds no products at all', async () => {
    const { connector } = fakeDirkRange((request) =>
      request.productIds ? Response.json({ data: null }) : recordedDirkRange(request),
    );

    await expect(connector.fetchRange([])).rejects.toBeInstanceOf(StoreBlockedError);
  });

  it('reads a product Dirk does not sell, answered as null, as left out', async () => {
    const { connector } = fakeDirkRange((request) =>
      request.productIds ? new Response(readRecording('dirk-products-not-sold.json')) : recordedDirkRange(request),
    );

    expect(await connector.fetchRange([])).toEqual([]);
  });
});
