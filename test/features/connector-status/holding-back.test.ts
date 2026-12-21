// What the Installation does once a Store has refused it (ADR-0010).
import { describe, expect, it } from 'vitest';
import { StoreBlockedError, StoreNetworkError } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const melk = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Melk', priceCents: 129 });
const hours = (api: { clock: { set(at: Date): void; now(): Date } }, h: number) =>
  api.clock.set(new Date(api.clock.now().getTime() + h * 3_600_000));

/** An Installation with Melk on the List at AH, which then blocks the daily Offer fetch. */
async function aBlockedAh() {
  const ah = new FakeConnector('ah', [melk]);
  const api = createTestApp({ now: '2026-12-09T07:30:00Z', listings: [melk], connectors: [ah] });
  await api.refreshCatalogue();
  const [found] = (await api.get('/api/search?q=melk')).body.results;
  await api.post('/api/list/items', { listingId: found.id });
  ah.failWith = new StoreBlockedError('AH: HTTP 403');
  await api.fetchOffers();
  return { api, ah };
}

describe('After a Block', () => {
  it('asks the Store nothing but one health check a day, the first 24 hours later', async () => {
    const { api, ah } = await aBlockedAh();
    const asked = ah.requestedRefs.length;

    await api.fetchOffers();
    expect(ah.requestedRefs).toHaveLength(asked);

    hours(api, 23);
    expect((await api.checkHealth()).body.connectors).toEqual([]);

    hours(api, 1);
    expect((await api.checkHealth()).body.connectors).toEqual([{ store: 'ah', ok: false, error: 'AH: HTTP 403', blocked: true }]);

    // Asked, so the next is a day after this one.
    expect((await api.checkHealth()).body.connectors).toEqual([]);
  });

  it('resumes everything once the health check succeeds', async () => {
    const { api, ah } = await aBlockedAh();
    ah.failWith = undefined;
    hours(api, 24);

    expect((await api.checkHealth()).body.connectors).toEqual([{ store: 'ah', ok: true }]);

    const asked = ah.requestedRefs.length;
    expect((await api.fetchOffers()).body.connectors).toEqual([{ store: 'ah', ok: true, listings: 1, offers: 0 }]);
    expect(ah.requestedRefs).toHaveLength(asked + 1);
  });
});

describe('A lasting Block', () => {
  it('follows 14 days of failed health checks: the Store is no longer allowed, and Settings say why', async () => {
    const { api } = await aBlockedAh();

    for (let day = 1; day <= 13; day++) {
      hours(api, 24);
      await api.checkHealth();
    }
    expect(allowedCodes(await api.get('/api/settings/stores'))).toEqual(['ah']);

    hours(api, 24);
    await api.checkHealth();

    const { stores } = (await api.get('/api/settings/stores')).body;
    expect(stores[0]).toEqual(expect.objectContaining({ code: 'ah', allowed: false, stoppedBecause: expect.stringContaining('14 days') }));
    // Nothing more is asked of it, not even a health check.
    hours(api, 24);
    expect((await api.checkHealth()).body.connectors).toEqual([]);
  });

  it('follows 3 blocked weekly refreshes in a row', async () => {
    const ah = new FakeConnector('ah').serveRange([melk]);
    const api = createTestApp({ now: '2026-12-04T02:00:00Z', connectors: [ah] });
    await api.refresh('ah');
    ah.failWith = new StoreBlockedError('AH: HTTP 403');

    for (let week = 1; week <= 3; week++) {
      hours(api, 7 * 24);
      expect((await api.refresh('ah')).status).toBe(502);
      // The health check lifts each Block, so that the next week's refresh is asked again.
      ah.failWith = undefined;
      hours(api, 24);
      if (week < 3) await api.checkHealth();
      ah.failWith = new StoreBlockedError('AH: HTTP 403');
      if (week < 3) hours(api, -24);
    }

    expect((await api.get('/api/settings/stores')).body.stores[0]).toEqual(
      expect.objectContaining({ allowed: false, stoppedBecause: expect.stringContaining('3 weekly refreshes') }),
    );
  });

  it('lasts until the Owner allows the Store again', async () => {
    const { api, ah } = await aBlockedAh();
    for (let day = 0; day < 15; day++) {
      hours(api, 24);
      await api.checkHealth();
    }
    ah.failWith = undefined;

    const { stores } = (await api.patch('/api/settings/stores', { allowed: ['ah'] })).body;

    expect(stores[0].allowed).toBe(true);
    expect(stores[0].stoppedBecause).toBeUndefined();
    expect((await api.fetchOffers()).body.connectors).toHaveLength(1);
  });

  it('sends one health check at once when the Owner allows the Store again; a pass resumes it', async () => {
    const { api, ah } = await aBlockedAh();
    for (let day = 0; day < 15; day++) {
      hours(api, 24);
      await api.checkHealth();
    }
    ah.failWith = undefined;

    const res = await api.patch('/api/settings/stores', { allowed: ['ah'] });

    expect(res.body.refused).toEqual([]);
    expect(res.body.stores[0]).toEqual(expect.objectContaining({ code: 'ah', allowed: true }));
    expect((await api.get('/api/connectors')).body.stopped).toEqual([]);
  });

  it('keeps the Store off, and tells the Owner at once, when that health check fails; no new 14 days of checks start', async () => {
    const { api } = await aBlockedAh();
    for (let day = 0; day < 15; day++) {
      hours(api, 24);
      await api.checkHealth();
    }

    const res = await api.patch('/api/settings/stores', { allowed: ['ah'] });

    expect(res.body.refused).toEqual([{ store: 'ah', error: 'AH: HTTP 403' }]);
    expect(res.body.stores[0]).toEqual(expect.objectContaining({ code: 'ah', allowed: false, stoppedBecause: expect.stringContaining('14 days') }));
    hours(api, 24);
    expect((await api.checkHealth()).body.connectors).toEqual([]);
    expect(allowedCodes(await api.get('/api/settings/stores'))).toEqual([]);
  });

  it('is said on every page: the Stores the Installation stopped asking', async () => {
    const { api } = await aBlockedAh();
    for (let day = 0; day < 15; day++) {
      hours(api, 24);
      await api.checkHealth();
    }

    expect((await api.get('/api/connectors')).body.stopped).toEqual([
      { store: { code: 'ah', name: 'AH' }, since: expect.any(String), reason: expect.stringContaining('14 days') },
    ]);
  });
});

function allowedCodes(res: { body: { stores: Array<{ code: string; allowed: boolean }> } }): string[] {
  return res.body.stores.filter((store) => store.allowed).map((store) => store.code);
}
