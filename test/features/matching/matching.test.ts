import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

interface ProductGroup {
  productId: number | null;
  name: string;
  listings: Array<{ store: { code: string }; name: string; productId: number | null }>;
}

/** Imports the Listings, searches, and returns the search's Product groups. */
async function productsFor(listings: SourceListing[], query: string) {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  expect(res.status).toBe(200);
  return res.body.products as ProductGroup[];
}

/** The Stores of each Product group, so a test reads as "these Stores sell one Product". */
const storesPerProduct = (groups: ProductGroup[]) =>
  groups.map((g) => g.listings.map((l) => l.store.code).sort());

describe('Matching the same Product across Stores', () => {
  it('links a Product whose name differs only in word order and size spelling', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Roomboter gezouten 250g', sizeText: '250 g' }),
        aListing({ store: 'jumbo', name: 'Campina gezouten roomboter 250 gram' }),
      ],
      'campina roomboter',
    );

    expect(storesPerProduct(groups)).toEqual([['ah', 'jumbo']]);
  });
});
