// Seam 2: the Jumbo Connector over recorded real responses. The transport is a fake fetch, so no
// request leaves the machine; the injected clock shows how far apart requests would be.
import { describe, expect, it } from 'vitest';
import { JUMBO_HEADERS } from '../../src/price-sources/jumbo/jumbo-connector.ts';
import { StoreBlockedError, StoreNetworkError } from '../../src/price-sources/price-source.ts';
import { fakeJumbo, jumboRefs, jumboSelling } from '../support/fake-jumbo.ts';
import { readRecording } from '../support/recordings.ts';
import { USER_AGENT, VERSION } from '../../src/price-sources/user-agent.ts';

describe('Jumbo Connector', () => {
  it('gives its range as the known Listings asked by sku: 20 per request, at least 1 s apart, with the same headers', async () => {
    const skus = Array.from({ length: 45 }, (_, i) => `${i + 1}PAK`);
    const { connector, sent } = fakeJumbo(jumboSelling(Object.fromEntries(skus.map((sku) => [sku, 100]))));

    const listings = await connector.fetchRange([...jumboRefs(...skus), ...jumboRefs('1PAK', 'retired:12')]);

    expect(listings.map((l) => l.storeListingId)).toEqual(skus);
    expect(sent.map((r) => Object.keys(r.variables).length)).toEqual([20, 20, 5]);
    expect(sent.map((r) => r.at - sent[0]!.at)).toEqual([0, 1000, 2000]);
    for (const request of sent) expect(request.headers).toBe(JUMBO_HEADERS);
    expect(sent.every((r) => r.query.startsWith('query Products('))).toBe(true);
  });

  it('leaves out of its range a sku Jumbo does not know', async () => {
    const { connector } = fakeJumbo(() => new Response(readRecording('jumbo-products-unknown-sku.json')));

    const listings = await connector.fetchRange(jumboRefs('699704ZK', '700651FLS', '999999ZZZ'));

    expect(listings.map((l) => [l.storeListingId, l.priceCents])).toEqual([
      ['699704ZK', 179],
      ['700651FLS', 799],
    ]);
  });

  it("sends exactly the website's client headers and this app's User-Agent, nothing else", async () => {
    const { connector, sent } = fakeJumbo();

    await connector.search('halfvolle melk');

    expect(sent[0]!.headers).toEqual({
      'content-type': 'application/json',
      accept: 'application/json',
      'apollographql-client-name': 'shopping-assist-nl',
      'apollographql-client-version': VERSION,
      'user-agent': USER_AGENT,
    });
    expect(sent[0]!.headers).toBe(JUMBO_HEADERS);
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://www.jumbo.com/api/graphql' });
  });

  it("searches Jumbo's products by keyword", async () => {
    const { connector, sent } = fakeJumbo();

    const results = await connector.search('  pindakaas ');

    expect(results.map((l) => l.storeListingId)).toContain('668551POT');
    expect(sent[0]!.variables).toEqual({ input: { searchType: 'keyword', searchTerms: 'pindakaas', offSet: 0 } });
  });

  it('looks products up by sku, and fetches their Offers without asking again', async () => {
    const { connector, sent } = fakeJumbo();

    const listings = await connector.fetchListings(jumboRefs('526937PAK', '698702PAK'));
    const offers = await connector.fetchOffers(jumboRefs('526937PAK', '698702PAK'));

    expect(listings.map((l) => l.storeListingId)).toEqual(['526937PAK', '698702PAK']);
    expect(offers.map((o) => o.listing.storeListingId)).toEqual(['526937PAK']);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.variables).toEqual({ s0: '526937PAK', s1: '698702PAK' });
  });

  it('declares a batch of 20 for a Price check, and fetches exactly the refs of one batch in one request', async () => {
    const { connector, sent } = fakeJumbo();
    const batch = Array.from({ length: connector.batchSize }, (_, i) => `${i + 1}PAK`);

    await connector.fetchListings(jumboRefs(...batch));

    expect(connector.batchSize).toBe(20);
    expect(sent.map((r) => Object.values(r.variables))).toEqual([batch]);
  });

  it('asks for at most 20 products per request, at least 1 second apart', async () => {
    const { connector, sent } = fakeJumbo();
    const skus = Array.from({ length: 45 }, (_, i) => `${i + 1}PAK`);

    await connector.fetchListings(jumboRefs(...skus));

    expect(sent.map((r) => Object.keys(r.variables).length)).toEqual([20, 20, 5]);
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.at - sent[i - 1]!.at).toBeGreaterThanOrEqual(1000);
  });

  it("returns only the Listings asked for, ignores other Stores' refs and ids that are not skus, and asks nothing without refs", async () => {
    const { connector, sent } = fakeJumbo();

    expect((await connector.fetchListings(jumboRefs('698702PAK'))).map((l) => l.storeListingId)).toEqual(['698702PAK']);
    sent.length = 0;
    expect(await connector.fetchListings([{ store: 'ah', storeListingId: 'wi3834' }])).toEqual([]);
    expect(await connector.fetchListings(jumboRefs('retired:12'))).toEqual([]);
    expect(await connector.fetchOffers()).toEqual([]);
    expect(await connector.fetchListings()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('reports itself healthy when the search finds products', async () => {
    const { connector } = fakeJumbo();

    expect(await connector.healthCheck()).toEqual({ ok: true });
  });

  it.each([
    ['a block (403)', () => new Response('Access Denied', { status: 403 }), 'Jumbo: HTTP 403'],
    ['rate limiting (429)', () => new Response('', { status: 429 }), 'Jumbo: HTTP 429'],
    ['a challenge page', () => new Response('<html>Checking your browser</html>'), 'not JSON'],
    ['an empty result', () => new Response('{"data":{"searchProducts":{"products":[]}}}'), 'no products'],
  ])('reports itself broken on %s, and does not try again', async (_name, answer, error) => {
    const { connector, sent } = fakeJumbo(answer);

    const health = await connector.healthCheck();

    expect(health).toMatchObject({ ok: false });
    expect((health as { error: string }).error).toContain(error);
    expect(sent).toHaveLength(1);
  });

  it('throws on a block rather than returning partial data', async () => {
    const { connector } = fakeJumbo(() => new Response('Access Denied', { status: 403 }));

    await expect(connector.fetchListings(jumboRefs('698702PAK'))).rejects.toThrow('HTTP 403');
  });
});

describe('Jumbo Connector: the refresh stops at the first sign of a block', () => {
  const skus = Array.from({ length: 45 }, (_, i) => `${i + 1}PAK`);

  /** What the range fails with when the second of its three requests is answered with `answer`. */
  const failureFrom = async (answer: () => Response) => {
    const selling = jumboSelling(Object.fromEntries(skus.map((sku) => [sku, 100])));
    const { connector, sent } = fakeJumbo((query, variables) => ('s0' in variables && variables.s0 !== '1PAK' ? answer() : selling(query, variables)));
    const error = await connector.fetchRange(jumboRefs(...skus)).then(
      () => undefined,
      (e: Error) => e,
    );
    // It stops at the first failure.
    expect(sent).toHaveLength(2);
    return error;
  };
  const blockPage = () => readRecording('ah-blocked-403.html');

  it.each([
    ['a 403', () => new Response(blockPage(), { status: 403 })],
    ['a 429', () => new Response('', { status: 429 })],
    ['a challenge page served as 200', () => new Response(blockPage())],
    ['a block page served as 503', () => new Response(blockPage(), { status: 503 })],
    ['a Cloudflare challenge served as 503', () => new Response('<!DOCTYPE html><title>Just a moment...</title>', { status: 503 })],
    ['a challenge named only in its headers', () => new Response('<html></html>', { status: 503, headers: { 'cf-mitigated': 'challenge' } })],
    ['JSON that holds no data', () => Response.json({ message: 'no' })],
    ['data that holds no products', () => Response.json({ data: {} })],
  ])('calls %s a block', async (_, answer) => {
    expect(await failureFrom(answer)).toBeInstanceOf(StoreBlockedError);
  });

  it.each([
    ['a 503', () => new Response('', { status: 503 })],
    [
      'a fetch that fails',
      (): Response => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('calls %s a network error', async (_, answer) => {
    expect(await failureFrom(answer)).toBeInstanceOf(StoreNetworkError);
  });

  it.each([
    ['a GraphQL error', () => new Response(readRecording('jumbo-graphql-error.json'))],
    ['another status (400)', () => new Response('', { status: 400 })],
  ])('fails on %s too, which is neither', async (_, answer) => {
    const error = await failureFrom(answer);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(StoreBlockedError);
    expect(error).not.toBeInstanceOf(StoreNetworkError);
  });
});
