import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { startFakeNtfy } from '../../support/fake-ntfy.ts';
import { createTestApp } from '../../support/test-app.ts';

const boter = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

const boterOffer = anOffer(boter, { mechanism: { kind: 'straight_price', priceCents: 199 }, description: 'voor 1.99' });
const melkOffer = anOffer(melk, { mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 }, description: '1+1 gratis' });

type Api = ReturnType<typeof createTestApp>;

let ntfy: Awaited<ReturnType<typeof startFakeNtfy>>;
beforeEach(async () => {
  ntfy = await startFakeNtfy();
});
afterEach(async () => {
  await ntfy.close();
});

/** A shopper with butter and milk in the catalogue, ntfy pointed at the fake, and AH running `offers`. */
async function aShopper(offers = [boterOffer]) {
  const ah = new FakeConnector('ah', [boter, melk], offers);
  const api = createTestApp({ listings: [boter, melk], connectors: [ah] });
  await api.refreshCatalogue();
  await api.patch('/api/settings', { ntfyServerUrl: ntfy.url, ntfyTopic: 'boodschappen' });
  return { api, ah };
}

/** Puts the Product on the List, which watches it. */
async function watch(api: Api, query: string): Promise<void> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  await api.post('/api/list/items', { listingId: found.id });
}

async function dailyFetch(api: Api) {
  const res = await api.fetchOffers();
  expect(res.status).toBe(200);
  return res.body;
}

describe('ntfy push after the daily Offer fetch', () => {
  it('publishes the Watched Products on Offer to the topic', async () => {
    const { api } = await aShopper([boterOffer, melkOffer]);
    await watch(api, 'botergoud');
    await watch(api, 'halfvolle');

    const fetched = await dailyFetch(api);

    expect(ntfy.published).toEqual([
      {
        method: 'POST',
        path: '/boodschappen',
        title: '2 Watched Products on Offer',
        message:
          'Campina Botergoud gezouten (250 g): AH voor 1.99 (until 13 Dec)\n' +
          'Campina Halfvolle melk (1 l): AH 1+1 gratis (until 13 Dec)',
      },
    ]);
    expect(fetched.push).toEqual({ status: 'sent', products: 2 });
  });
});

describe('ntfy push follows the List', () => {
  it('pushes an Offer on an unpicked Item, or on a fallback Product', async () => {
    const { api } = await aShopper([boterOffer, melkOffer]);
    await watch(api, 'botergoud');
    const [butter] = (await api.get('/api/list')).body.items;
    await api.patch(`/api/list/items/${butter.id}`, { picked: false });
    const [found] = (await api.get('/api/search?q=halfvolle')).body.results;
    await api.patch(`/api/list/items/${butter.id}`, { fallbackListingId: found.id });

    const fetched = await dailyFetch(api);

    expect(fetched.push).toEqual({ status: 'sent', products: 2 });
    expect(ntfy.published[0]?.title).toBe('2 Watched Products on Offer');
  });

  it('stops pushing for an Item taken off the List', async () => {
    const { api } = await aShopper();
    await watch(api, 'botergoud');
    const [butter] = (await api.get('/api/list')).body.items;
    await api.delete(`/api/list/items/${butter.id}`);

    const fetched = await dailyFetch(api);

    expect(ntfy.published).toEqual([]);
    expect(fetched.push).toEqual({ status: 'nothing_new' });
  });
});

describe('ntfy server of the Installation', () => {
  it('is https://ntfy.sh until an Owner chooses another, and the topic is one path segment', async () => {
    const { api } = await aShopper();
    await api.patch('/api/settings', { ntfyServerUrl: '', ntfyTopic: 'boodschappen' });
    await watch(api, 'botergoud');
    const sent = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));

    const fetched = await dailyFetch(api);

    expect(fetched.push).toEqual({ status: 'sent', products: 1 });
    expect(sent.mock.calls.map(([url, init]) => [url, init?.redirect])).toEqual([['https://ntfy.sh/boodschappen', 'manual']]);
    sent.mockRestore();
  });
});

describe('ntfy push is off until the Household sets a topic', () => {
  it.each([
    ['there is no topic', { ntfyTopic: '' }],
  ])('publishes nothing when %s', async (_, change) => {
    const { api } = await aShopper();
    await watch(api, 'botergoud');
    await api.patch('/api/settings', change);

    const fetched = await dailyFetch(api);

    expect(ntfy.published).toEqual([]);
    expect(fetched.push).toEqual({ status: 'disabled' });
  });

  it('pushes the running Offers on the first fetch after it is switched on', async () => {
    const { api } = await aShopper();
    await watch(api, 'botergoud');
    await api.patch('/api/settings', { ntfyTopic: '' });
    await dailyFetch(api);

    await api.patch('/api/settings', { ntfyTopic: 'boodschappen' });
    await dailyFetch(api);

    expect(ntfy.published).toHaveLength(1);
  });

  it('publishes nothing when no Watched Product is on Offer', async () => {
    const { api } = await aShopper([melkOffer]);
    await watch(api, 'botergoud');

    const fetched = await dailyFetch(api);

    expect(ntfy.published).toEqual([]);
    expect(fetched.push).toEqual({ status: 'nothing_new' });
  });
});

describe('ntfy push for an Offer already pushed', () => {
  it('is not sent again on a re-run, nor on a later day of the same Offer', async () => {
    const { api } = await aShopper();
    await watch(api, 'botergoud');
    await dailyFetch(api);

    const rerun = await dailyFetch(api);
    api.clock.advanceDays(1);
    await dailyFetch(api);

    expect(ntfy.published).toHaveLength(1);
    expect(rerun.push).toEqual({ status: 'nothing_new' });
    expect(rerun.watchedOnOffer).toHaveLength(1);
  });

  it('leaves that Product out when another Watched Product goes on Offer', async () => {
    const { api, ah } = await aShopper();
    await watch(api, 'botergoud');
    await watch(api, 'halfvolle');
    await dailyFetch(api);

    ah.offers = [boterOffer, melkOffer];
    const fetched = await dailyFetch(api);

    expect(ntfy.published[1]).toMatchObject({
      title: '1 Watched Product on Offer',
      message: 'Campina Halfvolle melk (1 l): AH 1+1 gratis (until 13 Dec)',
    });
    expect(fetched.push).toEqual({ status: 'sent', products: 1 });
  });

  it("is sent for next week's Offer, even with the same terms", async () => {
    const { api, ah } = await aShopper();
    await watch(api, 'botergoud');
    await dailyFetch(api);

    api.clock.set('2026-12-14T09:00:00Z');
    ah.offers = [{ ...boterOffer, validFrom: '2026-12-14', validUntil: '2026-12-20' }];
    await dailyFetch(api);

    expect(ntfy.published.map((p) => p.message)).toEqual([
      'Campina Botergoud gezouten (250 g): AH voor 1.99 (until 13 Dec)',
      'Campina Botergoud gezouten (250 g): AH voor 1.99 (until 20 Dec)',
    ]);
  });

  it('is sent again when the terms change within the same week', async () => {
    const { api, ah } = await aShopper();
    await watch(api, 'botergoud');
    await dailyFetch(api);

    ah.offers = [{ ...boterOffer, mechanism: { kind: 'straight_price', priceCents: 179 }, description: 'voor 1.79' }];
    await dailyFetch(api);

    expect(ntfy.published).toHaveLength(2);
  });
});

describe('ntfy push that fails', () => {
  it.each([
    ['the ntfy server refuses it', () => void (ntfy.status = 503)],
    ['the ntfy server redirects elsewhere', () => Object.assign(ntfy, { status: 301, location: `${ntfy.url}/elsewhere` })],
    ['the ntfy server cannot be reached', () => ntfy.close()],
  ])('does not fail the daily Offer fetch when %s', async (_, breakNtfy) => {
    const { api } = await aShopper();
    await watch(api, 'botergoud');
    await breakNtfy();

    const fetched = await dailyFetch(api);

    expect(fetched.connectors).toEqual([{ store: 'ah', ok: true, listings: 1, offers: 1 }]);
    expect(fetched.watchedOnOffer).toHaveLength(1);
    expect(fetched.push).toEqual({ status: 'failed', error: expect.any(String) });
  });

  it('is retried by a later run, and then not sent again', async () => {
    const { api } = await aShopper();
    await watch(api, 'botergoud');
    ntfy.status = 500;
    const failed = await dailyFetch(api);
    expect(failed.push).toEqual({ status: 'failed', error: 'ntfy: HTTP 500' });

    ntfy.status = 200;
    api.clock.advanceDays(1);
    const retried = await dailyFetch(api);
    await dailyFetch(api);

    expect(retried.push).toEqual({ status: 'sent', products: 1 });
    expect(ntfy.published).toHaveLength(1);
  });
});

describe('ntfy push with very many Offers', () => {
  it('stays a readable message, and says how many more there are', async () => {
    const goods = Array.from({ length: 80 }, (_, i) =>
      aListing({ store: 'ah', name: `Merk${i} Roomboter ongezouten van de boerderij`, sizeText: '250 g' }),
    );
    const offers = goods.map((good) => anOffer(good, { mechanism: { kind: 'straight_price', priceCents: 99 } }));
    const api = createTestApp({ listings: goods, connectors: [new FakeConnector('ah', goods, offers)] });
    await api.refreshCatalogue();
    await api.patch('/api/settings', { ntfyServerUrl: ntfy.url, ntfyTopic: 'boodschappen' });
    for (const [i] of goods.entries()) await watch(api, `merk${i} roomboter`);

    const fetched = await dailyFetch(api);
    await dailyFetch(api);

    expect(fetched.watchedOnOffer).toHaveLength(80);
    expect(ntfy.published).toHaveLength(1);
    const { title, message } = ntfy.published[0]!;
    expect(title).toBe('80 Watched Products on Offer');
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(4096);
    const lines = message.split('\n');
    expect(lines.at(-1)).toBe(`and ${80 - (lines.length - 1)} more: see the app`);
  });
});
