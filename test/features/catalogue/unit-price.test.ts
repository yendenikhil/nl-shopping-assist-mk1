import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

interface SearchResult {
  name: string;
  packSize: { amount: number; unit: 'g' | 'ml' | 'piece'; text: string } | null;
  unitPrice: { cents: number; per: 'kg' | 'l' | 'piece' } | null;
  comparable: boolean;
}

/** Puts one Listing in the Catalogue and finds it again through search. */
async function searched(listing: Partial<SourceListing> & { sizeText: string }): Promise<SearchResult> {
  const name = listing.name ?? 'Testproduct';
  const api = createTestApp({ listings: [aListing({ ...listing, name })] });
  await api.refreshCatalogue();
  const res = await api.get(`/api/search?q=${encodeURIComponent(name)}`);
  expect(res.body.results).toHaveLength(1);
  return res.body.results[0];
}

describe('Pack size and Unit price in search results', () => {
  it('shows a 250 g pack of butter at €4.75 as €19.00 per kg', async () => {
    const result = await searched({ sizeText: '250 g', priceCents: 475 });
    expect(result.packSize).toEqual({ amount: 250, unit: 'g', text: '250 g' });
    expect(result.unitPrice).toEqual({ cents: 1900, per: 'kg' });
    expect(result.comparable).toBe(true);
  });

  // Size strings as Checkjebon serves them, one row per unit and spelling.
  it.each([
    ['500 g', 199, { amount: 500, unit: 'g' }, { cents: 398, per: 'kg' }],
    ['200 gr.', 250, { amount: 200, unit: 'g' }, { cents: 1250, per: 'kg' }],
    ['430 gram.', 430, { amount: 430, unit: 'g' }, { cents: 1000, per: 'kg' }],
    ['100 GRAM', 100, { amount: 100, unit: 'g' }, { cents: 1000, per: 'kg' }],
    ['370 GRM', 370, { amount: 370, unit: 'g' }, { cents: 1000, per: 'kg' }],
    ['330GR', 330, { amount: 330, unit: 'g' }, { cents: 1000, per: 'kg' }],
    ['250 Grams', 250, { amount: 250, unit: 'g' }, { cents: 1000, per: 'kg' }],
    ['2 kg', 500, { amount: 2000, unit: 'g' }, { cents: 250, per: 'kg' }],
    ['1.5 KILO', 300, { amount: 1500, unit: 'g' }, { cents: 200, per: 'kg' }],
    ['1.25 KGrams', 500, { amount: 1250, unit: 'g' }, { cents: 400, per: 'kg' }],
    ['15KG', 1500, { amount: 15000, unit: 'g' }, { cents: 100, per: 'kg' }],
    ['750 ml', 300, { amount: 750, unit: 'ml' }, { cents: 400, per: 'l' }],
    ['200  ml', 100, { amount: 200, unit: 'ml' }, { cents: 500, per: 'l' }],
    ['500 mL', 100, { amount: 500, unit: 'ml' }, { cents: 200, per: 'l' }],
    ['375ML', 159, { amount: 375, unit: 'ml' }, { cents: 424, per: 'l' }],
    ['250 Mililiters', 100, { amount: 250, unit: 'ml' }, { cents: 400, per: 'l' }],
    ['75 cl', 600, { amount: 750, unit: 'ml' }, { cents: 800, per: 'l' }],
    ['75 CL.', 600, { amount: 750, unit: 'ml' }, { cents: 800, per: 'l' }],
    ['1 l', 149, { amount: 1000, unit: 'ml' }, { cents: 149, per: 'l' }],
    ['1 L', 149, { amount: 1000, unit: 'ml' }, { cents: 149, per: 'l' }],
    ['1 liter', 89, { amount: 1000, unit: 'ml' }, { cents: 89, per: 'l' }],
    ['2 LITER', 200, { amount: 2000, unit: 'ml' }, { cents: 100, per: 'l' }],
    ['1 Litre', 150, { amount: 1000, unit: 'ml' }, { cents: 150, per: 'l' }],
    ['0,25 lt', 100, { amount: 250, unit: 'ml' }, { cents: 400, per: 'l' }],
    ['10 stuks', 250, { amount: 10, unit: 'piece' }, { cents: 25, per: 'piece' }],
    ['6 Stuks', 300, { amount: 6, unit: 'piece' }, { cents: 50, per: 'piece' }],
    ['20 ST', 400, { amount: 20, unit: 'piece' }, { cents: 20, per: 'piece' }],
    ['4 st.', 200, { amount: 4, unit: 'piece' }, { cents: 50, per: 'piece' }],
  ] as const)('reads %j at %i cents', async (sizeText, priceCents, packSize, expected) => {
    const result = await searched({ sizeText, priceCents });
    expect(result.packSize).toMatchObject(packSize);
    expect(result.unitPrice).toEqual(expected);
  });

  it.each([
    ['1,5 l', 279, 1500, { cents: 186, per: 'l' }],
    ['0,75 l', 600, 750, { cents: 800, per: 'l' }],
    ['3,96 liter', 1188, 3960, { cents: 300, per: 'l' }],
    ['1,1 kilo', 1100, 1100, { cents: 1000, per: 'kg' }],
    ['217,5 g', 435, 217.5, { cents: 2000, per: 'kg' }],
    ['1,5L', 300, 1500, { cents: 200, per: 'l' }],
    ['1.5 L', 279, 1500, { cents: 186, per: 'l' }],
  ] as const)('reads the Dutch decimal comma (and the point) in %j', async (sizeText, priceCents, amount, expected) => {
    const result = await searched({ sizeText, priceCents });
    expect(result.packSize?.amount).toBe(amount);
    expect(result.unitPrice).toEqual(expected);
  });

  it.each([
    ['6 x 1,5 l', 1500, { amount: 9000, unit: 'ml' }, { cents: 167, per: 'l' }],
    ['6 × 1.5 L', 1500, { amount: 9000, unit: 'ml' }, { cents: 167, per: 'l' }],
    ['24 x 0,33 l', 1955, { amount: 7920, unit: 'ml' }, { cents: 247, per: 'l' }],
    ['24 x 330 ml', 1979, { amount: 7920, unit: 'ml' }, { cents: 250, per: 'l' }],
    ['4x 0,33 l', 400, { amount: 1320, unit: 'ml' }, { cents: 303, per: 'l' }],
    ['3 X 8 g', 120, { amount: 24, unit: 'g' }, { cents: 5000, per: 'kg' }],
    ['5 x 70gr', 350, { amount: 350, unit: 'g' }, { cents: 1000, per: 'kg' }],
    ['12x33cl', 1188, { amount: 3960, unit: 'ml' }, { cents: 300, per: 'l' }],
    ['4 x 6 x 330 ml', 2400, { amount: 7920, unit: 'ml' }, { cents: 303, per: 'l' }],
    ['6 x 1 L • Zonder doos', 3589, { amount: 6000, unit: 'ml' }, { cents: 598, per: 'l' }],
    ['12 x 10 st - met doos', 1200, { amount: 120, unit: 'piece' }, { cents: 10, per: 'piece' }],
    ['6 x 2 x 500 g • Zonder doos', 1200, { amount: 6000, unit: 'g' }, { cents: 200, per: 'kg' }],
    ['2 x 6 stuks', 300, { amount: 12, unit: 'piece' }, { cents: 25, per: 'piece' }],
  ] as const)('multiplies out the multipack %j', async (sizeText, priceCents, packSize, expected) => {
    const result = await searched({ sizeText, priceCents });
    expect(result.packSize).toMatchObject(packSize);
    expect(result.unitPrice).toEqual(expected);
  });

  it.each([
    [''],
    ['per stuk'],
    ['Per stuk'],
    ['per pakket'],
    ['per bos'],
    ['2 pers | 30 min'],
    ['2-3 pers|15 min'],
    ['los per kilo'],
    ['los per 500 g'],
    ['ca. 500 g'],
    ['1 kg (ca. 5 stuks)'],
    ['. CL'],
    ['. G'],
    ['4 + 2 stuks'],
    ['2 m x 6 cm'],
    ['20 wasbeurten'],
    ['12 rollen'],
    ['Tros'],
    ['0 g'],
  ])('keeps a Listing sized %j but marks it not comparable', async (sizeText) => {
    const result = await searched({ sizeText, priceCents: 299 });
    expect(result).toMatchObject({ name: 'Testproduct', packSize: null, unitPrice: null, comparable: false });
  });

  describe('when the size string is empty, the size at the end of the name is used', () => {
    it.each([
      ['Campina Botergoud Gezouten Roomboter 250 g', 339, { amount: 250, unit: 'g', text: '250 g' }, { cents: 1356, per: 'kg' }],
      ['Coca-Cola Zero Sugar 3x 8x250 ml', 1947, { amount: 6000, unit: 'ml', text: '3x 8x250 ml' }, { cents: 325, per: 'l' }],
      ['Alfa edel pils krat 24x30cl.', 1599, { amount: 7200, unit: 'ml', text: '24x30cl.' }, { cents: 222, per: 'l' }],
      ['Grand Sud - Merlot - 1L', 499, { amount: 1000, unit: 'ml', text: '1L' }, { cents: 499, per: 'l' }],
    ] as const)('%j', async (name, priceCents, packSize, expected) => {
      const result = await searched({ name, sizeText: '', priceCents });
      expect(result.packSize).toEqual(packSize);
      expect(result.unitPrice).toEqual(expected);
    });

    it.each([['Campina halfv. melk'], ['Campina Halfvolle Melk 1L Pak'], ['Ariel Wasmiddel Color, 20 Wasbeurten']])(
      'and %j has none, so it is not comparable',
      async (name) => {
        const result = await searched({ name, sizeText: '' });
        expect(result).toMatchObject({ packSize: null, unitPrice: null, comparable: false });
      },
    );
  });

  it.each([
    // Jumbo gives the size of one carton while the price is for the case.
    ['Campina Langlekker Volle Melk 1,5 L', '8 x 1.5 liter', 2229],
    // Jumbo gives the size of one bottle while the price is for the multipack.
    ["Coca-Cola Zero Sugar Multipack Mini's 6 x 200 ml", '200 ml', 369],
  ])('does not guess when %j disagrees with its size %j', async (name, sizeText, priceCents) => {
    const result = await searched({ name, sizeText, priceCents });
    expect(result).toMatchObject({ packSize: null, unitPrice: null, comparable: false });
  });

  it.each([
    // Dirk gives the multipack's total.
    ['Coca-Cola Zero 12x33 cl', '3,96 liter', 1188, { amount: 3960, unit: 'ml' }],
    // The name counts cartons, the size string gives litres: different measures, no conflict.
    ['1 de Beste Houdbare halfvolle melk 6 stuks', '6 liter', 534, { amount: 6000, unit: 'ml' }],
  ] as const)('trusts the size string when %j agrees with %j', async (name, sizeText, priceCents, packSize) => {
    const result = await searched({ name, sizeText, priceCents });
    expect(result.packSize).toMatchObject(packSize);
    expect(result.comparable).toBe(true);
  });
});
