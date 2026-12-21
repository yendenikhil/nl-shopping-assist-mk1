import { describe, expect, it } from 'vitest';
import { StoreBlockedError, StoreNetworkError } from '../../src/price-sources/price-source.ts';
import { fakeVomar, recordedVomar, vomarRefs } from '../support/fake-vomar.ts';
import { readRecording } from '../support/recordings.ts';
import { USER_AGENT } from '../../src/price-sources/user-agent.ts';

describe('Vomar Connector', () => {
  it("gives the whole range: the department list, then each main group's products, at least 1 s apart", async () => {
    const { connector, sent } = fakeVomar();

    const listings = await connector.fetchRange();

    expect(listings.map((l) => l.storeListingId)).toEqual(['134980', '135413']);
    expect(sent.map((r) => r.url)).toEqual([
      'https://www.vomar.nl/api/departments',
      'https://www.vomar.nl/api/products?department=10&mainGroup=100',
      'https://www.vomar.nl/api/products?department=10&mainGroup=101',
      'https://www.vomar.nl/api/products?department=40&mainGroup=404',
    ]);
    expect(sent.map((r) => r.at - sent[0]!.at)).toEqual([0, 1000, 2000, 3000]);
    expect(sent[0]!.headers).toEqual({
      accept: 'application/json',
      'user-agent': USER_AGENT,
    });
  });

  it('asks about particular Listings one at a time, and leaves out one Vomar no longer has', async () => {
    const { connector, sent } = fakeVomar();

    const listings = await connector.fetchListings([
      ...vomarRefs('118213', '999999', '118213', 'retired:7'),
      { store: 'dirk', storeListingId: '1341' },
    ]);

    expect(listings).toEqual([expect.objectContaining({ storeListingId: '118213', priceCents: 239 })]);
    expect(sent.map((r) => r.url)).toEqual([
      'https://www.vomar.nl/api/products/118213',
      'https://www.vomar.nl/api/products/999999',
    ]);
  });

  it('asks Vomar nothing for Offers, which it does not give, and has no search', async () => {
    const { connector, sent } = fakeVomar();

    expect(await connector.fetchOffers(vomarRefs('118213'))).toEqual([]);
    expect(await connector.search('havermout')).toEqual([]);
    expect(await connector.fetchListings()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('is healthy when it gets a known product with its price', async () => {
    expect(await fakeVomar().connector.healthCheck()).toEqual({ ok: true });
    expect(await fakeVomar(() => new Response('', { status: 503 })).connector.healthCheck()).toEqual({
      ok: false,
      error: 'Vomar /api/products/118213: HTTP 503',
    });
  });
});

describe('Vomar Connector: a block told apart from a network error', () => {
  /** What the refresh fails with when every main group answers `answer`. */
  const failureFrom = async (answer: () => Response) => {
    const { connector, sent } = fakeVomar((path) => (path === '/api/departments' ? recordedVomar(path) : answer()));
    const error = await connector.fetchRange().then(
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
    ['a block page served as 200', () => new Response(blockPage())],
    ['a block page served as 503', () => new Response(blockPage(), { status: 503 })],
    ['JSON that holds no products', () => Response.json({ message: 'no' })],
  ])('calls %s a block', async (_, answer) => {
    expect(await failureFrom(answer)).toBeInstanceOf(StoreBlockedError);
  });

  it.each([
    ['a 503', () => new Response('', { status: 503 })],
    ["a proxy's own error page", () => new Response('<html><head><title>502 Bad Gateway</title></head></html>', { status: 502 })],
    [
      'a fetch that fails',
      (): Response => {
        throw new TypeError('fetch failed');
      },
    ],
    [
      'a time-out',
      (): Response => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    ],
    ['a connection lost partway through the body', () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) }))],
  ])('calls %s a network error', async (_, answer) => {
    expect(await failureFrom(answer)).toBeInstanceOf(StoreNetworkError);
  });

  it('calls a 404 for a main group neither', async () => {
    const error = await failureFrom(() => new Response('', { status: 404 }));

    expect(error).not.toBeInstanceOf(StoreBlockedError);
    expect(error).not.toBeInstanceOf(StoreNetworkError);
    expect(error?.message).toBe('Vomar /api/products: HTTP 404');
  });

  it('calls an empty department list a block', async () => {
    const { connector } = fakeVomar(() => Response.json({ departments: [] }));

    await expect(connector.fetchRange()).rejects.toThrow(StoreBlockedError);
  });
});
