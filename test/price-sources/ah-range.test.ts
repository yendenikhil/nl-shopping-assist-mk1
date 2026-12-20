// Seam 2: the AH Connector's whole range, for the Catalogue refresh, over recorded responses.
import { describe, expect, it } from 'vitest';
import { StoreBlockedError, StoreNetworkError } from '../../src/price-sources/price-source.ts';
import { ahRefs, categoryAnswer, fakeAhRange, recordedAh } from '../support/fake-ah-range.ts';
import { readRecording } from '../support/recordings.ts';

/** AH's top-level categories on 19 December 2026. */
const TOP_CATEGORIES = [
  6401, 20885, 1301, 9344, 1651, 20128, 5481, 1192, 1730, 1355, 4246, 20824, 1796, 6409, 20129, 6405, 2457, 5881, 1043,
  20130, 6406, 1045, 11717, 1165, 18521, 18519, 1057,
];

const categoryPage = (id: number, page: number) =>
  `/mobile-services/product/search/v2?query=&sortOn=PRICELOWHIGH&taxonomyId=${id}&page=${page}&size=1000`;

const byId = (path: string) => path.startsWith('/mobile-services/product/search/v2/products?');
const askedIds = (sent: { path: string }[]) =>
  sent.filter((r) => byId(r.path)).map((r) => new URL(r.path, 'https://api.ah.nl').searchParams.getAll('ids').map(Number));

describe("AH Connector: the whole range", () => {
  it('reads every page of every top-level category, one request at a time, and gives each product once', async () => {
    const { connector, sent } = fakeAhRange();

    const listings = await connector.fetchRange([]);

    expect(listings.map((l) => l.storeListingId)).toEqual(['wi54074', 'wi4164', 'wi198412']);
    expect(listings[0]).toEqual({
      store: 'ah',
      storeListingId: 'wi54074',
      name: 'AH Komkommer',
      priceCents: 89,
      sizeText: 'per stuk',
      url: 'https://www.ah.nl/producten/product/wi54074',
    });
    const [token, ...categories] = sent.map((r) => r.path);
    expect(token).toBe('/mobile-auth/v1/auth/token/anonymous');
    expect(categories).toEqual([categoryPage(6401, 0), categoryPage(6401, 1), ...TOP_CATEGORIES.slice(1).map((id) => categoryPage(id, 0))]);
    expect(sent.map((r) => r.at - sent[0]!.at)).toEqual(sent.map((_, i) => i * 1000));
  });

  it('reads a category of more than 3000 products from both ends of the price order', async () => {
    // AH answers 400 from the fourth page of any listing (19 December 2026).
    const product = (webshopId: number) => ({ webshopId, title: `Product ${webshopId}`, priceBeforeBonus: 1 });
    const pages: Record<string, number[]> = { 'PRICELOWHIGH 0': [1], 'PRICELOWHIGH 1': [2], 'PRICELOWHIGH 2': [3], 'PRICEHIGHLOW 0': [5], 'PRICEHIGHLOW 1': [4, 3] };
    const { connector } = fakeAhRange((path) => {
      const params = new URL(path, 'https://api.ah.nl').searchParams;
      if (params.get('taxonomyId') !== '6401') return recordedAh(path);
      if (Number(params.get('page')) > 2) return new Response('', { status: 400 });
      const ids = pages[`${params.get('sortOn')} ${params.get('page')}`] ?? pages[`PRICELOWHIGH ${params.get('page')}`] ?? [];
      return categoryAnswer(ids.map(product), 4);
    });

    const listings = await connector.fetchRange([]);

    expect(listings.map((l) => l.storeListingId)).toEqual(expect.arrayContaining(['wi1', 'wi2', 'wi3', 'wi4', 'wi5']));
  });

  it('looks up by id each known Listing no category returned, and adds those AH still sells', async () => {
    const { connector, sent } = fakeAhRange();

    // 210716 is in the assortment, 189766 and 230725 are gone, AH does not return 999999.
    const listings = await connector.fetchRange(ahRefs('wi210716', 'wi189766', 'wi230725', 'wi999999'));

    expect(listings.map((l) => l.storeListingId)).toEqual(['wi54074', 'wi4164', 'wi198412', 'wi210716']);
    expect(askedIds(sent)).toEqual([[210716, 189766, 230725, 999999]]);
  });

  it('does not ask again about a product a category reported, sold there or not', async () => {
    const { connector, sent } = fakeAhRange();

    // Sold (54074), without a price (491171), no longer and not in the assortment (806, 217120).
    await connector.fetchRange([...ahRefs('wi54074', 'wi491171', 'wi806', 'wi217120'), { store: 'dirk', storeListingId: '1' }]);

    expect(askedIds(sent)).toEqual([]);
  });

  it('names those AH sells but gives no price for, in a category or by id', async () => {
    const byId = [{ webshopId: 210716, title: 'Nurofen', orderAvailabilityStatus: 'IN_ASSORTMENT' }];
    const { connector } = fakeAhRange((path) => (path.includes('/product/search/v2/products') ? Response.json(byId) : recordedAh(path)));
    const unpriced: string[] = [];

    const listings = await connector.fetchRange(ahRefs('wi491171', 'wi806', 'wi210716', 'wi999999'), (id) => unpriced.push(id));

    // 806 is gone and 999999 is not returned: neither is sold.
    expect(unpriced.sort()).toEqual(['wi210716', 'wi491171']);
    expect(listings.map((l) => l.storeListingId)).not.toContain('wi210716');
  });

  it('asks about at most 50 ids per request', async () => {
    const { connector, sent } = fakeAhRange();

    await connector.fetchRange(ahRefs(...Array.from({ length: 120 }, (_, i) => `wi${900_000 + i}`)));

    expect(askedIds(sent).map((ids) => ids.length)).toEqual([50, 50, 20]);
  });
});

describe('AH Connector: a block told apart from a network error in a refresh', () => {
  type Step = 'token' | 'category' | 'by id';
  const stepOf = (path: string): Step =>
    path.includes('/auth/token/') ? 'token' : byId(path) ? 'by id' : 'category';

  /** What the refresh fails with when `step` answers `answer`; the steps before it answer as recorded. */
  const failureAt = async (step: Step, answer: () => Response) => {
    const { connector, sent } = fakeAhRange((path) => (stepOf(path) === step ? answer() : recordedAh(path)));
    const error = await connector.fetchRange(ahRefs('wi210716')).then(
      () => undefined,
      (e: Error) => e,
    );
    // It stops at the first failure.
    expect(stepOf(sent.at(-1)!.path)).toBe(step);
    expect(sent.filter((r) => stepOf(r.path) === step)).toHaveLength(1);
    return error;
  };
  const blockPage = () => readRecording('ah-blocked-403.html');
  const steps: Step[] = ['token', 'category', 'by id'];

  describe.each(steps)('at the %s step', (step) => {
    it.each([
      ['a 403', () => new Response(blockPage(), { status: 403 })],
      ['a 429', () => new Response('', { status: 429 })],
      ['a block page served as 200', () => new Response(blockPage())],
      ['a block page served as 503', () => new Response(blockPage(), { status: 503 })],
      ['JSON without the data', () => Response.json({ message: 'no' })],
    ])('calls %s a block', async (_, answer) => {
      expect(await failureAt(step, answer)).toBeInstanceOf(StoreBlockedError);
    });

    it.each([
      ['a 503', () => new Response('', { status: 503 })],
      [
        'a fetch that fails',
        (): Response => {
          throw new TypeError('fetch failed');
        },
      ],
    ])('calls %s a network error', async (_, answer) => {
      expect(await failureAt(step, answer)).toBeInstanceOf(StoreNetworkError);
    });
  });

  it('calls a top-level category without a single product a block', async () => {
    const error = await failureAt('category', () => categoryAnswer([], 0));

    expect(error).toBeInstanceOf(StoreBlockedError);
    expect(error?.message).toBe('AH: category 6401 holds no products');
  });

  it('calls a 404 for a category neither', async () => {
    const error = await failureAt('category', () => new Response('', { status: 404 }));

    expect(error).not.toBeInstanceOf(StoreBlockedError);
    expect(error).not.toBeInstanceOf(StoreNetworkError);
    expect(error?.message).toBe('AH /mobile-services/product/search/v2: HTTP 404');
  });
});
