import { describe, expect, it } from 'vitest';
import type { StoreCode } from '../../../src/stores.ts';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

type Api = ReturnType<typeof createTestApp>;

/** One Product sold at several Stores: same name and Pack size, so the Matcher links them. */
function aProductAt(name: string, sizeText: string, prices: Partial<Record<StoreCode, number>>): SourceListing[] {
  return Object.entries(prices).map(([store, priceCents]) =>
    aListing({ store: store as StoreCode, name, sizeText, priceCents }),
  );
}

/** A fresh app with the catalogue imported. */
async function aShopper(listings: SourceListing[]): Promise<Api> {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

/** Puts the first search hit on the List, the way a shopper does. */
async function addToList(api: Api, query: string, body: Record<string, unknown> = {}): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  const added = await api.post('/api/list/items', { listingId: first.id, ...body });
  return added.body.id;
}

interface TripItem {
  itemId: number;
  name: string;
  reason: string;
  best: { store: { code: string }; effectivePriceCents: number };
}

/** Each Item's assigned Store, by Item name. */
function storesOf(trip: { items: TripItem[] }): Record<string, string> {
  return Object.fromEntries(trip.items.map((item) => [item.name, item.best.store.code]));
}

function itemNamed(trip: { items: TripItem[] }, name: string): TripItem {
  const item = trip.items.find((i) => i.name === name);
  if (!item) throw new Error(`no Item ${name} on the Trip`);
  return item;
}

// Kaas is only sold at AH, so AH is the Trip's main Store.
const kaasOnlyAtAh = aListing({ store: 'ah', name: 'Old Amsterdam plakken', priceCents: 429, sizeText: '150 g' });

describe('Store assignment: the move threshold', () => {
  it("doesn't move an Item off the main Store to save €0.30", async () => {
    const api = await aShopper([kaasOnlyAtAh, ...aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: 119 })]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Campina Halfvolle melk': 'ah' });
    expect(itemNamed(trip, 'Campina Halfvolle melk')).toMatchObject({ reason: 'move_threshold', best: { effectivePriceCents: 149 } });
  });

  it('moves an Item to another Store to save €0.60', async () => {
    const api = await aShopper([kaasOnlyAtAh, ...aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: 89 })]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Campina Halfvolle melk': 'jumbo' });
    expect(itemNamed(trip, 'Campina Halfvolle melk').reason).toBe('cheapest');
  });

  it('uses the move threshold from the settings', async () => {
    const api = await aShopper([kaasOnlyAtAh, ...aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: 119 })]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    const saved = await api.patch('/api/settings', { moveThresholdCents: 25 });
    expect(saved.status).toBe(200);
    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Campina Halfvolle melk': 'jumbo' });
  });
});
