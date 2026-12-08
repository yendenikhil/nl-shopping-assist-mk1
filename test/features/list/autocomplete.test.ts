import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const catalogue = [
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'jumbo', name: 'Melkan Halfvolle melk', priceCents: 99, sizeText: '1 l' }),
  aListing({ store: 'dirk', name: 'Zuivelhoeve Halfvolle melk met een hele lange naam', priceCents: 129, sizeText: '1 l' }),
];

async function aShopper() {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  return api;
}

type Suggestion = { id: number; name: string; previouslyAdded: boolean };

async function autocomplete(api: Awaited<ReturnType<typeof aShopper>>, query: string): Promise<Suggestion[]> {
  const res = await api.get(`/api/list/autocomplete?q=${encodeURIComponent(query)}`);
  expect(res.status).toBe(200);
  return res.body.suggestions;
}

async function listingNamed(api: Awaited<ReturnType<typeof aShopper>>, name: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(name)}`);
  const match = (res.body.results as Array<{ id: number; name: string }>).find((l) => l.name === name);
  if (!match) throw new Error(`no Listing named ${name}`);
  return match.id;
}

describe('Autocomplete', () => {
  it('suggests catalogue Products when nothing has been added before', async () => {
    const api = await aShopper();
    const suggestions = await autocomplete(api, 'halfvolle melk');
    expect(suggestions.map((s) => s.name)).toEqual([
      'Melkan Halfvolle melk',
      'Campina Halfvolle melk',
      'Zuivelhoeve Halfvolle melk met een hele lange naam',
    ]);
    expect(suggestions.every((s) => !s.previouslyAdded)).toBe(true);
  });

  it('ranks a Product added before above better catalogue matches', async () => {
    const api = await aShopper();
    const zuivelhoeve = 'Zuivelhoeve Halfvolle melk met een hele lange naam';
    await api.post('/api/list/items', { listingId: await listingNamed(api, zuivelhoeve) });

    const suggestions = await autocomplete(api, 'halfvolle melk');
    expect(suggestions[0]).toEqual(expect.objectContaining({ name: zuivelhoeve, previouslyAdded: true }));
    expect(suggestions.slice(1).map((s) => s.previouslyAdded)).toEqual([false, false]);
  });

  it('still ranks an Item first after it was removed (bought) from the List', async () => {
    const api = await aShopper();
    const zuivelhoeve = 'Zuivelhoeve Halfvolle melk met een hele lange naam';
    const added = await api.post('/api/list/items', { listingId: await listingNamed(api, zuivelhoeve) });
    await api.delete(`/api/list/items/${added.body.id}`);

    const [first] = await autocomplete(api, 'melk');
    expect(first).toEqual(expect.objectContaining({ name: zuivelhoeve, previouslyAdded: true }));
  });

  it('only suggests previous Items that match what is typed', async () => {
    const api = createTestApp({
      listings: [...catalogue, aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', sizeText: '250 g' })],
    });
    await api.post('/api/catalogue/import');
    await api.post('/api/list/items', { listingId: await listingNamed(api, 'Campina Botergoud gezouten') });

    const suggestions = await autocomplete(api, 'halfvolle');
    expect(suggestions.map((s) => s.name)).not.toContain('Campina Botergoud gezouten');
  });

  describe('an unbranded description', () => {
    const brands = ['Campina', 'Arla', 'Melkan', 'Zuivelhoeve', 'AH', 'Jumbo', 'Optimel', 'Friesche Vlag', 'Lidl', 'Dirk'];
    const bioMilks = brands.map((brand, i) =>
      aListing({ store: 'ah', storeListingId: `bio-${i}`, name: `${brand} Biologische halfvolle melk`, sizeText: '1 l' }),
    );
    const others = [
      aListing({ store: 'ah', storeListingId: 'plain', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
      aListing({ store: 'ah', storeListingId: 'bio-yoghurt', name: 'Arla Biologische yoghurt', sizeText: '500 g' }),
    ];

    it('offers the top few candidate Products across brands', async () => {
      const api = createTestApp({ listings: [...others, ...bioMilks] });
      await api.post('/api/catalogue/import');

      const suggestions = await autocomplete(api, 'melk bio');
      expect(suggestions).toHaveLength(8);
      for (const s of suggestions) expect(s.name).toMatch(/Biologische halfvolle melk$/);
    });

    it('adds the exact variant the shopper picks', async () => {
      const api = createTestApp({ listings: [...others, ...bioMilks] });
      await api.post('/api/catalogue/import');

      const picked = (await autocomplete(api, 'melk bio')).find((s) => s.name === 'Arla Biologische halfvolle melk');
      await api.post('/api/list/items', { listingId: picked?.id });

      const list = await api.get('/api/list');
      expect(list.body.items).toEqual([
        expect.objectContaining({ product: expect.objectContaining({ name: 'Arla Biologische halfvolle melk' }) }),
      ]);
    });
  });

  it('suggests nothing for an empty query', async () => {
    const api = await aShopper();
    expect(await autocomplete(api, '  ')).toEqual([]);
  });
});
