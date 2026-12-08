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

/** Imports one Listing and finds it again through search. */
async function searched(listing: Partial<SourceListing> & { sizeText: string }): Promise<SearchResult> {
  const api = createTestApp({ listings: [aListing({ name: 'Testproduct', ...listing })] });
  await api.post('/api/catalogue/import');
  const res = await api.get('/api/search?q=testproduct');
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
});
