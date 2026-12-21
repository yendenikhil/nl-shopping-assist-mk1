import { describe, expect, it } from 'vitest';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0010: a Price check leaves out a Listing fetched live in the last 15 minutes.
const boter = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Campina Botergoud', priceCents: 465 });

async function priceCheck(api: ReturnType<typeof createTestApp>) {
  const found = (await api.get('/api/search?q=botergoud')).body.results[0];
  return api.post('/api/listings/refresh', { listingIds: [found.id] });
}

describe('Price check and recently fetched Listings', () => {
  it('does not ask the Store again for a Listing fetched live 14 minutes ago', async () => {
    const ah = new FakeConnector('ah', [boter]);
    const api = createTestApp({ listings: [boter], connectors: [ah] });
    await api.refreshCatalogue();
    api.clock.set('2026-12-08T09:00:30Z');
    await priceCheck(api);
    const asked = ah.requestedRefs.length;

    api.clock.set('2026-12-08T09:14:00Z');
    const again = await priceCheck(api);

    expect(ah.requestedRefs.length).toBe(asked);
    expect(again.status).toBe(200);
    expect(again.body.listings[0]).toMatchObject({ priceCents: 465 });
  });

  it('asks again once the live price is 15 minutes old', async () => {
    const ah = new FakeConnector('ah', [boter]);
    const api = createTestApp({ listings: [boter], connectors: [ah] });
    await api.refreshCatalogue();
    api.clock.set('2026-12-08T09:00:30Z');
    await priceCheck(api);
    const asked = ah.requestedRefs.length;

    api.clock.set('2026-12-08T09:15:30Z');
    await priceCheck(api);

    expect(ah.requestedRefs.length).toBeGreaterThan(asked);
  });
});
