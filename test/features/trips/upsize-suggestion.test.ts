import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

/** 250 g at €3.55: €14.20 per kg. */
const boter250 = aListing({ store: 'dirk', storeListingId: 'boter-250', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
/** The same good in a 500 g pack, at a price per kg that `cents` sets. */
const boter500 = (priceCents: number, store: SourceListing['store'] = 'dirk') =>
  aListing({ store, storeListingId: 'boter-500', name: 'Campina Botergoud gezouten', priceCents, sizeText: '500 g' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(listings: SourceListing[]): Promise<Api> {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

/** Puts the 250 g pack on the List and validates it. */
async function validateBoter(api: Api, quantity = 1) {
  const res = await api.get('/api/search?q=botergoud');
  const small = (res.body.results as Array<{ id: number; sizeText: string }>).find((r) => r.sizeText === '250 g')!;
  const added = await api.post('/api/list/items', { listingId: small.id, quantity });
  const trip = await api.post('/api/trips');
  return { itemId: added.body.id as number, trip: trip.body };
}

describe('Upsize suggestion', () => {
  it('proposes a 500 g pack that is 20% cheaper per kg', async () => {
    // €5.68 for 500 g is €11.36 per kg: 20% lower, and €1.42 less than two 250 g packs' worth.
    const api = await aShopper([boter250, boter500(568)]);
    const { itemId, trip } = await validateBoter(api);

    const [item] = trip.items;
    expect(item).toMatchObject({ itemId, best: { name: 'Campina Botergoud gezouten', priceCents: 355 } });
    expect(item.suggestions).toEqual([
      expect.objectContaining({
        kind: 'upsize',
        option: expect.objectContaining({
          store: { code: 'dirk', name: 'Dirk' },
          packSize: expect.objectContaining({ amount: 500, unit: 'g' }),
          unitPrice: { cents: 1136, per: 'kg' },
          priceCents: 568,
        }),
        savingsCents: 142,
      }),
    ]);
  });

  it('does not propose a larger pack only 10% cheaper per kg', async () => {
    // €6.39 for 500 g is €12.78 per kg: 10% lower (it would still save €0.71).
    const api = await aShopper([boter250, boter500(639)]);
    const { trip } = await validateBoter(api);
    expect(trip.items[0].suggestions).toEqual([]);
  });

  it('does not propose a larger pack that saves less than €0.50', async () => {
    const small = aListing({ store: 'ah', storeListingId: 'pesto-100', name: 'Grand Italia Pesto', priceCents: 100, sizeText: '100 g' });
    const large = aListing({ store: 'ah', storeListingId: 'pesto-200', name: 'Grand Italia Pesto', priceCents: 160, sizeText: '200 g' });
    const api = await aShopper([small, large]);
    const res = await api.get('/api/search?q=pesto');
    const smallId = res.body.results.find((r: { sizeText: string }) => r.sizeText === '100 g').id;
    await api.post('/api/list/items', { listingId: smallId });

    const trip = await api.post('/api/trips');
    // 20% cheaper per kg, but only €0.40 less than two 100 g jars.
    expect(trip.body.items[0].suggestions).toEqual([]);
  });

  it('does not propose a different good in a larger pack', async () => {
    const ongezouten = aListing({ store: 'dirk', storeListingId: 'ongezouten-500', name: 'Campina Botergoud ongezouten', priceCents: 450, sizeText: '500 g' });
    const api = await aShopper([boter250, ongezouten]);
    const { trip } = await validateBoter(api);
    expect(trip.items[0].suggestions).toEqual([]);
  });
});

describe('Upsize suggestion and the Trip', () => {
  const boter500Ah = boter500(568, 'ah');

  it('does not propose a larger pack at a Store excluded for this Trip', async () => {
    const api = await aShopper([boter250, boter500Ah]);
    const { trip } = await validateBoter(api);
    expect(trip.items[0].suggestions).toHaveLength(1);

    const res = await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'ah' });
    expect(res.body.items[0].suggestions).toEqual([]);
  });

  it('only proposes a larger pack when the Trip still fits the Store cap and buys everything else', async () => {
    // Botergoud 250 g and the hagelslag are both sold at Dirk only; the 500 g pack only at Jumbo.
    const hagel = aListing({ store: 'dirk', storeListingId: 'hagel', name: 'De Ruijter Hagelslag puur', priceCents: 299, sizeText: '390 g' });
    const api = await aShopper([boter250, boter500(568, 'jumbo'), hagel]);
    const { trip } = await validateBoter(api);
    const hagelId = (await api.get('/api/search?q=hagelslag')).body.results[0].id;
    await api.post('/api/list/items', { listingId: hagelId });

    await api.patch('/api/settings', { storeCap: 1 });
    // Validating adds the hagelslag to the open draft, which is planned again under the Store cap.
    const capped = (await api.post('/api/trips')).body;
    expect(capped.items.flatMap((i: { suggestions: unknown[] }) => i.suggestions)).toEqual([]);

    await api.patch('/api/settings', { storeCap: 2 });
    const roomy = (await api.get('/api/trips/latest')).body;
    expect(roomy.items.flatMap((i: { suggestions: unknown[] }) => i.suggestions)).toHaveLength(1);
    expect(roomy.id).toBe(trip.id); // the same open draft, planned again
  });

  it('never strands the Item once the suggestion is taken', async () => {
    const api = await aShopper([boter250, boter500Ah]);
    const { itemId, trip } = await validateBoter(api);
    const [suggestion] = trip.items[0].suggestions;

    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${suggestion.id}/accept`);

    expect(res.body.notMatched).toEqual([]);
    expect(res.body.items[0].best.store.code).toBe('ah');
  });
});

describe('Deciding on an Upsize suggestion', () => {
  it('swaps the option for this Trip when accepted', async () => {
    const api = await aShopper([boter250, boter500(568)]);
    const { itemId, trip } = await validateBoter(api, 2);
    const [suggestion] = trip.items[0].suggestions;

    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${suggestion.id}/accept`);

    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({
      itemId,
      quantity: 2,
      best: { listingId: suggestion.option.listingId, priceCents: 568, effectivePriceCents: 1136 },
      suggestions: [],
      acceptedSuggestions: [suggestion.id],
    });
    const confirmed = await api.post(`/api/trips/${trip.id}/confirm`);
    expect(confirmed.body.storeLists[0].items[0].option).toMatchObject({ priceCents: 568 });

    // Only this Trip: the List keeps the 250 g pack, and a later Trip (after closing this one) suggests again.
    expect((await api.get('/api/list')).body.items[0].product).toMatchObject({ sizeText: '250 g' });
    await api.post(`/api/trips/${trip.id}/close`);
    const next = await validateBoter(api);
    expect(next.trip.items[0]).toMatchObject({ best: { priceCents: 355 }, suggestions: [{ id: suggestion.id }] });
  });

  it('remembers a rejection on the Item, so it is not suggested again', async () => {
    const api = await aShopper([boter250, boter500(568)]);
    const { itemId, trip } = await validateBoter(api);
    const [suggestion] = trip.items[0].suggestions;

    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${suggestion.id}/reject`);
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ best: { priceCents: 355 }, suggestions: [] });

    api.clock.advanceDays(7);
    await api.post('/api/catalogue/import');
    const nextWeek = await api.get('/api/trips/latest');
    expect(nextWeek.body.items[0].suggestions).toEqual([]);
    expect((await api.get('/api/list')).body.items[0]).toMatchObject({ id: itemId, rejectedSuggestions: 1 });
  });

  it('keeps the rejection when the Item is bought and put on the List again next week', async () => {
    const api = await aShopper([boter250, boter500(568)]);
    const { itemId, trip } = await validateBoter(api);
    await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${trip.items[0].suggestions[0].id}/reject`);
    await api.post(`/api/trips/${trip.id}/confirm`);
    await api.patch(`/api/trips/${trip.id}/items/${itemId}`, { ticked: true });
    await api.post(`/api/trips/${trip.id}/close`);
    // The bought Item stays on the List, unpicked; next week it is Picked again.
    expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ id: itemId, picked: false })]);

    api.clock.advanceDays(7);
    await api.patch(`/api/list/items/${itemId}`, { picked: true });
    const nextWeek = await api.post('/api/trips');
    expect(nextWeek.body.items[0].suggestions).toEqual([]);

    await api.delete(`/api/list/items/${itemId}/rejected-suggestions`);
    expect((await api.get('/api/trips/latest')).body.items[0].suggestions).toHaveLength(1);
  });

  it("keeps the Item's rejections when it is swapped to another Listing, also those from Items bought before", async () => {
    const boter250Ah = aListing({ store: 'ah', storeListingId: 'boter-250-ah', name: 'Campina Botergoud gezouten', priceCents: 369, sizeText: '250 g' });
    const api = await aShopper([boter250, boter250Ah, boter500(568)]);
    const first = await validateBoter(api);
    await api.post(`/api/trips/${first.trip.id}/items/${first.itemId}/suggestions/${first.trip.items[0].suggestions[0].id}/reject`);
    await api.post(`/api/trips/${first.trip.id}/confirm`);
    await api.patch(`/api/trips/${first.trip.id}/items/${first.itemId}`, { ticked: true });
    await api.post(`/api/trips/${first.trip.id}/close`);

    // A new Item for the same Product next week, then swapped to the AH Listing of it.
    api.clock.advanceDays(7);
    const next = await validateBoter(api);
    const { id: ahId } = (await api.get('/api/search?q=botergoud')).body.results.find(
      (r: { store: { code: string }; sizeText: string }) => r.store.code === 'ah' && r.sizeText === '250 g',
    );
    await api.put(`/api/list/items/${next.itemId}/product`, { listingId: ahId });

    expect((await api.get('/api/trips/latest')).body.items[0].suggestions).toEqual([]);
  });

  it("brings a rejected suggestion back once the Item's rejections are reset", async () => {
    const api = await aShopper([boter250, boter500(568)]);
    const { itemId, trip } = await validateBoter(api);
    await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${trip.items[0].suggestions[0].id}/reject`);

    const reset = await api.delete(`/api/list/items/${itemId}/rejected-suggestions`);
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ id: itemId, rejectedSuggestions: 0 });

    const again = await api.get('/api/trips/latest');
    expect(again.body.items[0].suggestions).toEqual([expect.objectContaining({ kind: 'upsize', savingsCents: 142 })]);
  });

  it('only decides suggestions the draft Trip is making', async () => {
    const api = await aShopper([boter250, boter500(568)]);
    const { itemId, trip } = await validateBoter(api);
    const { id } = trip.items[0].suggestions[0];

    expect((await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/upsize-999/accept`)).status).toBe(404);
    expect((await api.post(`/api/trips/${trip.id}/items/999/suggestions/${id}/reject`)).status).toBe(404);
    await api.post(`/api/trips/${trip.id}/confirm`);
    expect((await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${id}/accept`)).status).toBe(409);
  });
});
