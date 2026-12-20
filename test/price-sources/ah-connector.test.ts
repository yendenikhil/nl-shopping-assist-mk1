// Seam 2: the AH Connector over recorded real responses. The transport is a fake fetch, so no
// request leaves the machine; the injected clock shows how far apart requests would be.
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.ts';
import { AhConnector } from '../../src/price-sources/ah/ah-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { USER_AGENT } from '../../src/price-sources/user-agent.ts';
import { readRecording } from '../support/recordings.ts';

interface SentRequest {
  method: string;
  url: string;
  authorization: string | null;
  headers: Record<string, string>;
  at: number;
}

/** A fake AH: answers the token call and product calls with recordings, and logs every request. */
function fakeAh(options: { expireFirstToken?: boolean } = {}) {
  const clock = new FakeClock('2026-12-09T07:30:00Z');
  const sent: SentRequest[] = [];
  let tokens = 0;
  let expireNext = options.expireFirstToken ?? false;
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    sent.push({ method: init?.method ?? 'GET', url, authorization: headers.get('authorization'), headers: Object.fromEntries(headers), at: clock.now().getTime() });
    if (url.endsWith('/mobile-auth/v1/auth/token/anonymous')) {
      tokens += 1;
      return Response.json({ access_token: `token-${tokens}`, refresh_token: 'r', expires_in: 604798 });
    }
    if (expireNext) {
      expireNext = false;
      return new Response('{"message":"unauthorized"}', { status: 401 });
    }
    if (url.includes('/product/search/v2/products?')) return new Response(readRecording('ah-products-by-ids.json'));
    if (url.includes('/product/search/v2?')) return new Response(readRecording('ah-search-n-voor-x.json'));
    return new Response('not found', { status: 404 });
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new AhConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent, clock };
}

const refs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'ah' as const, storeListingId }));

describe('AH Connector', () => {
  it('gets an anonymous token first, then fetches the Listings by id with it', async () => {
    const { connector, sent } = fakeAh();

    const listings = await connector.fetchListings(refs('wi3834', 'wi127487'));

    expect(listings.map((l) => l.storeListingId)).toContain('wi3834');
    expect(sent.map((r) => r.method + ' ' + new URL(r.url).pathname + new URL(r.url).search)).toEqual([
      'POST /mobile-auth/v1/auth/token/anonymous',
      'GET /mobile-services/product/search/v2/products?ids=3834&ids=127487&sortOn=INPUT_PRODUCT_IDS',
    ]);
    expect(sent[0]!.authorization).toBeNull();
    expect(sent[1]!.authorization).toBe('Bearer token-1');
  });

  it('names this app and sends only the two headers AH needs to answer', async () => {
    const { connector, sent } = fakeAh();

    await connector.fetchListings(refs('wi3834'));

    expect(sent[0]!.headers).toEqual({
      'user-agent': USER_AGENT,
      'x-application': 'AHWEBSHOP',
      accept: 'application/json',
      'content-type': 'application/json',
    });
    expect(sent[1]!.headers).toEqual({ ...sent[0]!.headers, authorization: 'Bearer token-1' });
  });

  it('leaves at least 1 second between any two requests', async () => {
    const { connector, sent } = fakeAh();

    await connector.fetchListings(refs('wi3834'));
    await connector.search('philadelphia');
    await connector.fetchListings(refs('wi127487'));

    expect(sent).toHaveLength(4);
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.at - sent[i - 1]!.at).toBeGreaterThanOrEqual(1000);
  });

  it('declares a batch of 50 for a Price check, and fetches exactly the refs of one batch in one request', async () => {
    const { connector, sent } = fakeAh();
    const batch = Array.from({ length: connector.batchSize }, (_, i) => `wi${i + 1}`);

    await connector.fetchListings(refs(...batch));

    expect(connector.batchSize).toBe(50);
    const asked = sent.filter((r) => r.url.includes('/products?')).map((r) => new URL(r.url).searchParams.getAll('ids'));
    expect(asked).toEqual([batch.map((id) => id.slice(2))]);
  });

  it('asks for at most 50 products per request', async () => {
    const { connector, sent } = fakeAh();
    const many = Array.from({ length: 120 }, (_, i) => `wi${i + 1}`);

    await connector.fetchListings(refs(...many));

    const batches = sent.filter((r) => r.url.includes('/products?')).map((r) => new URL(r.url).searchParams.getAll('ids').length);
    expect(batches).toEqual([50, 50, 20]);
  });

  it('reuses its token, and gets a new one when AH says it has expired', async () => {
    const { connector, sent } = fakeAh({ expireFirstToken: true });

    await connector.fetchListings(refs('wi3834'));
    await connector.fetchListings(refs('wi3834'));

    expect(sent.filter((r) => r.url.endsWith('/token/anonymous'))).toHaveLength(2);
    expect(sent.at(-1)!.authorization).toBe('Bearer token-2');
  });

  it('fetches the Offers for the Listings it just fetched without asking AH again', async () => {
    const { connector, sent } = fakeAh();

    await connector.fetchListings(refs('wi3834', 'wi159871'));
    const offers = await connector.fetchOffers(refs('wi3834', 'wi159871'));

    expect(offers.map((o) => [o.listing.storeListingId, o.description])).toEqual([['wi3834', '1+1 gratis']]);
    expect(sent.filter((r) => r.url.includes('/products?'))).toHaveLength(1);
  });

  it('only returns what was asked for, and nothing for refs that are not AH products', async () => {
    const { connector, sent } = fakeAh();

    const offers = await connector.fetchOffers([...refs('wi238834'), { store: 'jumbo', storeListingId: '698702PAK' }]);

    expect(offers.map((o) => o.listing.storeListingId)).toEqual(['wi238834']);
    expect(await connector.fetchListings([{ store: 'dirk', storeListingId: '1341' }])).toEqual([]);
    expect(sent.filter((r) => r.url.includes('/products?'))).toHaveLength(1);
  });

  it('cannot list Offers without Listings: AH Bonus pages carry no product ids', async () => {
    const { connector, sent } = fakeAh();
    expect(await connector.fetchOffers()).toEqual([]);
    expect(await connector.fetchListings()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('searches without the sponsored products AH injects', async () => {
    const { connector } = fakeAh();
    const results = await connector.search('philadelphia');
    expect(results.map((l) => l.storeListingId)).not.toContain('wi624534');
    expect(results.map((l) => l.storeListingId)).toContain('wi384175');
  });

  it('reports itself healthy when a known product has a price', async () => {
    const { connector } = fakeAh();
    expect(await connector.healthCheck()).toEqual({ ok: true });
  });

  it('fails with the HTTP status when AH refuses', async () => {
    const clock = new FakeClock('2026-12-09T07:30:00Z');
    const fetch = async () => new Response('gone', { status: 503 });
    const connector = new AhConnector({
      http: new PoliteHttp({ fetch, clock, sleep: async (ms) => clock.set(new Date(clock.now().getTime() + ms)) }),
    });
    await expect(connector.fetchListings(refs('wi3834'))).rejects.toThrow(/503/);
    expect(await connector.healthCheck()).toEqual({ ok: false, error: expect.stringMatching(/503/) });
  });

  it('gives up on a request AH never answers, and can still send the next one', async () => {
    let calls = 0;
    const fetch = (_url: string, init?: RequestInit): Promise<Response> => {
      calls += 1;
      if (calls > 1) return Promise.resolve(new Response('ok'));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      });
    };
    const http = new PoliteHttp({ fetch, sleep: async () => {}, timeoutMs: 20 });

    await expect(http.request('https://api.ah.nl/slow')).rejects.toThrow(/timeout/i);
    expect(await (await http.request('https://api.ah.nl/next')).text()).toBe('ok');
  });
});
