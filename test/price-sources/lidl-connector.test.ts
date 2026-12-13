// Seam 2: the Lidl Connector over a recorded real page. The transport is a fake fetch.
import { describe, expect, it } from 'vitest';
import { fakeLidl } from '../support/fake-lidl.ts';

const OFFERS_PAGE = 'https://www.lidl.nl/c/store/aanbiedingen/a10008785';
const refs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'lidl' as const, storeListingId }));

describe('Lidl Connector', () => {
  it('fetches the offers page once for the Listings and Offers asked for', async () => {
    const { connector, sent } = fakeLidl();

    const listings = await connector.fetchListings(refs('80954', '9077'));
    const offers = await connector.fetchOffers(refs('80954', '9077'));

    expect(listings.map((l) => l.storeListingId)).toEqual(['80954']);
    expect(offers.map((o) => o.listing.storeListingId)).toEqual(['80954']);
    expect(sent.map((r) => r.url)).toEqual([OFFERS_PAGE]);
  });

  it('answers a Price check in one batch, since one page has every Listing', async () => {
    const { connector } = fakeLidl();

    expect(connector.batchSize).toBe(Infinity);
  });

  it('makes no request when none of the refs are Lidl Listings', async () => {
    const { connector, sent } = fakeLidl();

    expect(await connector.fetchListings([{ store: 'ah', storeListingId: '80954' }])).toEqual([]);
    expect(await connector.fetchOffers([])).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('lists everything on the offers page when asked without refs', async () => {
    const { connector } = fakeLidl();

    expect(await connector.fetchListings()).toHaveLength(7);
    expect((await connector.fetchOffers()).length).toBeGreaterThan(0);
  });

  it('never searches: Lidl\'s robots.txt disallows its search', async () => {
    const { connector, sent } = fakeLidl();

    expect(await connector.search('kiwi')).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('leaves at least 1 second between requests', async () => {
    const { connector, sent } = fakeLidl();

    await connector.fetchListings(refs('80954'));
    await connector.healthCheck();

    expect(sent[1]!.at - sent[0]!.at).toBeGreaterThanOrEqual(1000);
  });

  it('is healthy when the offers page has product cards', async () => {
    expect(await fakeLidl().connector.healthCheck()).toEqual({ ok: true });
  });

  it('fails when Lidl refuses, or the page has no product cards any more', async () => {
    const refused = fakeLidl(() => new Response('gone', { status: 503 })).connector;
    await expect(refused.fetchListings(refs('80954'))).rejects.toThrow(/503/);
    expect(await refused.healthCheck()).toEqual({ ok: false, error: expect.stringMatching(/503/) });

    const changed = fakeLidl(() => new Response('<html>Nieuwe site</html>')).connector;
    await expect(changed.fetchOffers(refs('80954'))).rejects.toThrow(/no product cards/);
    expect(await changed.healthCheck()).toEqual({ ok: false, error: expect.stringMatching(/no product cards/) });
  });
});
