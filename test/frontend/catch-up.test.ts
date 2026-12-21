import { describe, expect, it } from 'vitest';
// @ts-expect-error The page's script is plain JavaScript, with no types.
import { createCatchUp, itemIdsOf } from '../../public/catch-up.js';
import { aListing } from '../support/fake-price-source.ts';
import { createTestApp } from '../support/test-app.ts';

// #145: the page's catch-up logic against the real API (the fake `get` is the app).

describe('catching up', () => {
  async function pages() {
    const nik = createTestApp({ listings: [aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' })], memberName: 'Nik' });
    await nik.refreshCatalogue();
    const anna = createTestApp({ db: nik.deps.db, memberName: 'Anna' });
    const get = async (app: typeof nik, path: string) => (await app.get(path)).body;
    const [found] = (await nik.get('/api/search?q=halfvolle')).body.results as Array<{ id: number }>;
    return { nik, anna, get, listingId: found!.id };
  }

  it('redraws and announces what another Member changed, and not its own changes', async () => {
    const { nik, anna, get, listingId } = await pages();
    const reloads: number[] = [];
    const shown: string[][] = [];
    const annas = createCatchUp({ get: (path: string) => get(anna, path), reload: async () => reloads.push(1), show: (o: Array<{ text: string }>) => shown.push(o.map((e) => e.text)) });
    await annas.resync();

    await annas.check();
    expect(reloads).toHaveLength(0); // nothing new: no redraw

    await nik.post('/api/list/items', { listingId });
    await annas.check();
    expect(reloads).toHaveLength(1);
    expect(shown).toEqual([['Nik added Campina Halfvolle melk']]);

    await annas.check();
    expect(reloads).toHaveLength(1); // asked again: nothing newer

    const own = (await anna.get('/api/list')).body.items[0];
    await anna.patch(`/api/list/items/${own.id}`, { picked: false });
    await annas.check();
    expect(reloads).toHaveLength(2); // redrawn, but not announced to the Member who made it
    expect(shown).toHaveLength(1);
  });

  it('knows the Items an entry touched', () => {
    expect(itemIdsOf(['item:5', 'trip-item:2:7', 'trip:2', 'trip-store:2:ah'])).toEqual([5, 7]);
  });
});
