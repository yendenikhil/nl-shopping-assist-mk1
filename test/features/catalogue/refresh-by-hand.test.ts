import { describe, expect, it } from 'vitest';
import {
  refreshByHand,
  RefreshedRecentlyError,
} from '../../../src/features/catalogue/catalogue-refresh.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const havermout = aListing({ store: 'vomar', storeListingId: '1', name: 'Brinta Havermout', priceCents: 239 });

// ADR-0010: the refresh command refuses a Store refreshed successfully in the last 24 hours.
describe('Catalogue refresh by hand', () => {
  it('refuses a Store refreshed successfully in the last 24 hours, and says when it may be again', async () => {
    const vomar = new FakeConnector('vomar').serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar] });
    await refreshByHand(api.deps, 'vomar');

    api.clock.set('2026-12-09T08:00:00Z'); // 23 h later

    await expect(refreshByHand(api.deps, 'vomar')).rejects.toThrow(RefreshedRecentlyError);
    await expect(refreshByHand(api.deps, 'vomar')).rejects.toThrow(/refreshed .* in the last 24 hours/i);
  });

  it('refreshes again once 24 hours have passed', async () => {
    const vomar = new FakeConnector('vomar').serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar] });
    await refreshByHand(api.deps, 'vomar');

    api.clock.set('2026-12-09T09:00:00Z');

    expect(await refreshByHand(api.deps, 'vomar')).toMatchObject({ store: 'vomar', listings: 1 });
  });

  it('is not held back by a refresh that failed', async () => {
    const vomar = new FakeConnector('vomar').serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar] });
    vomar.failWith = new Error('down');
    await expect(refreshByHand(api.deps, 'vomar')).rejects.toThrow('down');
    vomar.failWith = undefined;

    expect(await refreshByHand(api.deps, 'vomar')).toMatchObject({ listings: 1 });
  });
});
