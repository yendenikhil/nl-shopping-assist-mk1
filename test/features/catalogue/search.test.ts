import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const catalogue = [
  aListing({ store: 'ah', name: 'Campina Botergoud gezouten roomboter', priceCents: 475, sizeText: '250 g' }),
  aListing({ store: 'jumbo', name: 'Campina Botergoud Gezouten Roomboter 250 g', priceCents: 339 }),
  aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'vomar', name: 'Campina halfv. melk', priceCents: 269 }),
  aListing({ store: 'jumbo', name: 'Calvé Pindakaas Regular 350 g', priceCents: 349, sizeText: '350 g' }),
  aListing({ store: 'dirk', name: 'Calvé Pindakaas', priceCents: 299, sizeText: '350 g' }),
  aListing({ store: 'vomar', name: 'Coca cola zero gekoeld 375ml', priceCents: 159, sizeText: '375ML' }),
  aListing({ store: 'ah', name: 'AH Melkchocolade reep', priceCents: 129 }),
  aListing({ store: 'dirk', name: '1 de Beste Halfvolle melk', priceCents: 89, sizeText: '1 liter' }),
];

async function searchFor(query: string) {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  expect(res.status).toBe(200);
  return res.body.results as Array<{ store: { code: string }; name: string; priceCents: number }>;
}

const names = (results: Array<{ name: string }>) => results.map((r) => r.name);

describe('Search across Stores', () => {
  it('finds a brand at every Store that sells it', async () => {
    const results = await searchFor('campina botergoud');
    expect(results.map((r) => r.store.code).sort()).toEqual(['ah', 'dirk', 'jumbo']);
  });

  it('ignores word order and case', async () => {
    expect(names(await searchFor('ROOMBOTER gezouten campina'))).toEqual(
      expect.arrayContaining(['Campina Botergoud gezouten roomboter', 'Campina Botergoud Gezouten Roomboter 250 g']),
    );
  });

  it('ignores accents', async () => {
    expect(names(await searchFor('calve pindakaas'))).toEqual(
      expect.arrayContaining(['Calvé Pindakaas Regular 350 g', 'Calvé Pindakaas']),
    );
  });

  it('matches the start of a word', async () => {
    expect(names(await searchFor('pinda'))).toHaveLength(2);
  });

  it('tolerates a typo', async () => {
    expect(names(await searchFor('campna halfvole'))).toContain('Campina Halfvolle melk');
  });

  it('treats a hyphenated brand like separate words', async () => {
    expect(names(await searchFor('coca-cola zero'))).toEqual(['Coca cola zero gekoeld 375ml']);
  });

  it('lists whole-word matches before matches inside a longer word', async () => {
    const results = names(await searchFor('melk'));
    expect(results.at(-1)).toBe('AH Melkchocolade reep');
    expect(results).toContain('Campina Halfvolle melk');
  });

  it('requires every word of the query to match', async () => {
    expect(names(await searchFor('campina pindakaas'))).toEqual([]);
  });

  it('returns nothing for an empty query', async () => {
    expect(await searchFor('  ')).toEqual([]);
  });
});
