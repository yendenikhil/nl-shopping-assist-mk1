// Seam 1: the Offer folder (GLOSSARY) through the API. A Store's folder is fetched in the daily
// Offer fetch, whatever the household buys; its Offers attach to Listings the catalogue has.
import { describe, expect, it } from 'vitest';
import { fakeAhFolder } from '../../support/fake-ah-folder.ts';
import { fakeDirk } from '../../support/fake-dirk.ts';
import { fakeJumbo } from '../../support/fake-jumbo.ts';
import { readRecording } from '../../support/recordings.ts';
import { aFolderOffer, aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const witlof = aListing({ store: 'ah', storeListingId: 'wi238834', name: 'Hollandse witlof', priceCents: 229, sizeText: '4 stuks' });
const witlofVoor = aFolderOffer({ storeListingId: 'wi238834', name: 'AH Witlof 4 stuks', description: 'voor 1.49' });
const kaki = aFolderOffer({
  storeListingId: 'wi197314',
  name: 'AH Kaki fruit',
  mechanism: { kind: 'n_plus_m_free', buy: 2, free: 2 },
  description: '2+2 gratis',
});
const roomboter = aFolderOffer({
  name: 'Alle AH Roomboter 250 gram',
  mechanism: { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 },
  description: '2e halve prijs',
});

const NOW = '2026-12-09T07:30:00Z';

type Api = ReturnType<typeof createTestApp>;
type Folder = Array<{ name: string; store: { code: string }; listingId: number | null }>;

function aShopper(ah: FakeConnector, listings = [witlof]): Api {
  return createTestApp({ now: NOW, listings, connectors: [ah] });
}

/** Every folder Offer running today, read from the Offers tab's This week's Offers, with its Store. */
async function folderOf(api: Api): Promise<Folder> {
  type ThisWeek = { stores: Array<{ store: { code: string; name: string }; offers: Array<{ inCatalogue: boolean }> }> };
  const { stores } = (await api.get('/api/offers/this-week')).body as ThisWeek;
  return stores.flatMap(({ store, offers }) =>
    offers.map(({ inCatalogue: _, ...offer }) => ({ store: { code: store.code, name: store.name }, ...offer })),
  ) as unknown as Folder;
}
const brokenOf = async (api: Api) => (await api.get('/api/connectors')).body.broken;

describe('Offer folder, daily fetch', () => {
  it('stores the folder whatever the household buys, and running it twice does not duplicate it', async () => {
    const ah = new FakeConnector('ah').serveFolder([witlofVoor, kaki, roomboter]);
    const api = aShopper(ah);
    await api.post('/api/catalogue/import');

    const first = await api.post('/api/offers/fetch');
    await api.post('/api/offers/fetch');

    expect(first.body.folders).toEqual([{ store: 'ah', ok: true, offers: 3 }]);
    expect(first.body.connectors).toEqual([{ store: 'ah', ok: true, listings: 0, offers: 0 }]);
    expect(await folderOf(api)).toHaveLength(3);
  });

  it('shows the folder with its Store, name, link, text and dates, and whether it is on a Listing', async () => {
    const api = aShopper(new FakeConnector('ah').serveFolder([witlofVoor, kaki, roomboter]));
    await api.post('/api/catalogue/import');
    await api.post('/api/offers/fetch');

    const offers = await folderOf(api);

    expect(offers).toEqual([
      {
        store: { code: 'ah', name: 'AH' },
        name: 'AH Witlof 4 stuks',
        url: 'https://example.test/ah/wi238834',
        listingId: expect.any(Number),
        mechanism: { kind: 'straight_price', priceCents: 149 },
        description: 'voor 1.49',
        validFrom: '2026-12-07',
        validUntil: '2026-12-13',
        loyaltyCard: 'bonuskaart',
      },
      expect.objectContaining({ name: 'AH Kaki fruit', listingId: null, url: 'https://example.test/ah/wi197314' }),
      // A group Offer has no product link: it links to the Store's Offers page.
      expect.objectContaining({ name: 'Alle AH Roomboter 250 gram', listingId: null, url: 'https://www.ah.nl/bonus' }),
    ]);
  });

  it('puts an Offer on a catalogue Product on its Listing, and the Listing shows it in search, autocomplete and the List', async () => {
    const api = aShopper(new FakeConnector('ah').serveFolder([witlofVoor]));
    await api.post('/api/catalogue/import');
    const [found] = (await api.get('/api/search?q=witlof')).body.results;
    await api.post('/api/list/items', { listingId: found.id });

    await api.post('/api/offers/fetch');

    const offer = {
      description: 'voor 1.49',
      mechanism: { kind: 'straight_price', priceCents: 149 },
      validFrom: '2026-12-07',
      validUntil: '2026-12-13',
      loyaltyCard: 'bonuskaart',
      onOffer: true,
    };
    expect((await api.get('/api/offers')).body.offers).toEqual([expect.objectContaining({ listingId: found.id, description: 'voor 1.49' })]);
    const search = (await api.get('/api/search?q=witlof')).body;
    expect(search.results[0]).toMatchObject({ id: found.id, offer });
    expect(search.products[0].listings[0]).toMatchObject({ id: found.id, offer });
    const candidate = (await api.get('/api/list/autocomplete?q=witlof')).body.candidates[0];
    expect(candidate).toMatchObject({ id: found.id, offer });
    expect(candidate.listings[0]).toMatchObject({ offer });
    expect((await api.get('/api/list')).body.items[0].product).toMatchObject({ listingId: found.id, offer });
  });

  it('shows an Offer on a Product the household never tracked, without asking AH about any Listing', async () => {
    const ah = new FakeConnector('ah').serveFolder([witlofVoor]);
    const api = aShopper(ah);
    await api.post('/api/catalogue/import');

    await api.post('/api/offers/fetch');

    expect((await api.get('/api/search?q=witlof')).body.results[0].offer).toMatchObject({ description: 'voor 1.49', onOffer: true });
    expect(ah.requestedRefs).toEqual([]);
  });

  it('shows an Offer that saves nothing at quantity 1 (1+1 for one), but not as On Offer', async () => {
    const oneplusone = aFolderOffer({
      storeListingId: 'wi238834',
      name: 'AH Witlof 4 stuks',
      mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 },
      description: '1+1 gratis',
    });
    const api = aShopper(new FakeConnector('ah').serveFolder([oneplusone]));
    await api.post('/api/catalogue/import');
    await api.post('/api/offers/fetch');

    expect((await api.get('/api/search?q=witlof')).body.results[0].offer).toMatchObject({ description: '1+1 gratis', onOffer: false });
  });

  it('stores an Offer on a Product the catalogue lacks without a Listing, and attaches it after an import adds the Product', async () => {
    const kakiListing = aListing({ store: 'ah', storeListingId: 'wi197314', name: 'AH Kaki fruit', priceCents: 89, sizeText: '1 stuk' });
    const api = aShopper(new FakeConnector('ah').serveFolder([kaki]));
    await api.post('/api/catalogue/import');
    await api.post('/api/offers/fetch');
    expect(await folderOf(api)).toEqual([expect.objectContaining({ name: 'AH Kaki fruit', listingId: null })]);
    expect((await api.get('/api/offers')).body.offers).toEqual([]);

    api.baseline.listings = [witlof, kakiListing];
    await api.post('/api/catalogue/import');

    const [found] = (await api.get('/api/search?q=kaki')).body.results;
    expect(await folderOf(api)).toEqual([expect.objectContaining({ name: 'AH Kaki fruit', listingId: found.id })]);
    expect(found.offer).toMatchObject({ description: '2+2 gratis' });
    expect((await api.get('/api/offers')).body.offers).toEqual([expect.objectContaining({ listingId: found.id })]);
  });

  it('keeps a group Offer for browsing and attaches it to no Listing', async () => {
    const boter = aListing({ store: 'ah', storeListingId: 'wi5', name: 'AH Roomboter 250 gram', priceCents: 299, sizeText: '250 g' });
    const api = aShopper(new FakeConnector('ah').serveFolder([roomboter]), [boter]);
    await api.post('/api/catalogue/import');

    await api.post('/api/offers/fetch');
    await api.post('/api/catalogue/import');

    expect(await folderOf(api)).toEqual([expect.objectContaining({ name: 'Alle AH Roomboter 250 gram', listingId: null })]);
    expect((await api.get('/api/offers')).body.offers).toEqual([]);
    expect((await api.get('/api/search?q=roomboter')).body.results[0].offer).toBeNull();
  });

  it('replaces the folder with the new one: an Offer AH stopped running goes', async () => {
    const ah = new FakeConnector('ah').serveFolder([witlofVoor, kaki]);
    const api = aShopper(ah);
    await api.post('/api/catalogue/import');
    await api.post('/api/offers/fetch');

    ah.folder = [kaki];
    await api.post('/api/offers/fetch');

    expect((await folderOf(api)).map((o) => o.name)).toEqual(['AH Kaki fruit']);
    expect((await api.get('/api/search?q=witlof')).body.results[0].offer).toBeNull();
  });

  it('ignores Offers past their last day', async () => {
    const api = aShopper(new FakeConnector('ah').serveFolder([witlofVoor, kaki]));
    await api.post('/api/catalogue/import');
    await api.post('/api/offers/fetch');
    expect(await folderOf(api)).toHaveLength(2);

    api.clock.advanceDays(5);

    expect(await folderOf(api)).toEqual([]);
    expect((await api.get('/api/offers')).body.offers).toEqual([]);
    expect((await api.get('/api/search?q=witlof')).body.results[0].offer).toBeNull();
  });

  it('does not duplicate an Offer the household refresh already stored for the same Listing', async () => {
    const ah = new FakeConnector(
      'ah',
      [witlof],
      [
        {
          listing: { store: 'ah', storeListingId: 'wi238834' },
          mechanism: { kind: 'straight_price', priceCents: 149 },
          description: 'voor 1.49',
          validFrom: '2026-12-07',
          validUntil: '2026-12-13',
          loyaltyCard: 'bonuskaart',
        },
      ],
    ).serveFolder([witlofVoor]);
    const api = aShopper(ah);
    await api.post('/api/catalogue/import');
    const [found] = (await api.get('/api/search?q=witlof')).body.results;
    await api.post('/api/list/items', { listingId: found.id });

    await api.post('/api/offers/fetch');

    expect((await api.get('/api/offers')).body.offers).toHaveLength(1);
  });

  it('a failed folder fetch keeps the last folder, shows "Connector broken" for that Store, and the other Stores still run', async () => {
    const ah = new FakeConnector('ah').serveFolder([witlofVoor]);
    const dirkMelk = aListing({ store: 'dirk', storeListingId: '1', name: 'Dirk Melk', priceCents: 99 });
    const dirk = new FakeConnector('dirk').serveFolder([aFolderOffer({ store: 'dirk', name: 'Dirk Aanbieding' })]);
    const api = createTestApp({ now: NOW, listings: [witlof, dirkMelk], connectors: [ah, dirk] });
    await api.post('/api/catalogue/import');
    await api.post('/api/offers/fetch');

    ah.folderFailWith = new Error('AH Bonus: HTTP 500');
    dirk.folder = [aFolderOffer({ store: 'dirk', name: 'Dirk Aanbieding', description: 'nieuw' })];
    const fetched = await api.post('/api/offers/fetch');

    expect(fetched.body.folders).toEqual([
      { store: 'ah', ok: false, error: 'AH Bonus: HTTP 500' },
      { store: 'dirk', ok: true, offers: 1 },
    ]);
    const folder = await folderOf(api);
    expect(folder.filter((o) => o.store.code === 'ah')).toEqual([expect.objectContaining({ name: 'AH Witlof 4 stuks', description: 'voor 1.49' })]);
    expect(folder.find((o) => o.store.code === 'dirk')).toMatchObject({ description: 'nieuw' });
    expect(await brokenOf(api)).toEqual([expect.objectContaining({ store: { code: 'ah', name: 'AH' }, error: 'AH Bonus: HTTP 500' })]);

    ah.folderFailWith = undefined;
    await api.post('/api/offers/fetch');
    expect(await brokenOf(api)).toEqual([]);
  });

  it('stays "Connector broken" when the household refresh failed, even though the folder was fetched', async () => {
    const ah = new FakeConnector('ah', [witlof]).serveFolder([witlofVoor]);
    const api = aShopper(ah);
    await api.post('/api/catalogue/import');
    const [found] = (await api.get('/api/search?q=witlof')).body.results;
    await api.post('/api/list/items', { listingId: found.id });

    ah.failWith = new Error('AH down');
    await api.post('/api/offers/fetch');

    expect(await brokenOf(api)).toHaveLength(1);
  });

  it('a Connector without a folder is simply not asked for one', async () => {
    const api = aShopper(new FakeConnector('ah'));
    await api.post('/api/catalogue/import');

    const fetched = await api.post('/api/offers/fetch');

    expect(fetched.body.folders).toEqual([]);
  });
});

describe('Offer folder, AH recording', () => {
  it("stores AH's real Bonus folder: products, groups for browsing, no online-only", async () => {
    const { connector } = fakeAhFolder();
    const kakiListing = aListing({ store: 'ah', storeListingId: 'wi197314', name: 'AH Kaki fruit', priceCents: 89, sizeText: '1 stuk' });
    const api = createTestApp({ now: NOW, listings: [kakiListing], connectors: [connector] });
    await api.post('/api/catalogue/import');

    const fetched = await api.post('/api/offers/fetch');
    await api.post('/api/offers/fetch');

    expect(fetched.body.folders).toEqual([{ store: 'ah', ok: true, offers: expect.any(Number) }]);
    const offers = await folderOf(api);
    expect(offers).toHaveLength(fetched.body.folders[0].offers);
    expect(offers.map((o) => o.name)).not.toContain('Online only: WaterWipes babydoekjes 6-pack');
    expect(offers.find((o) => o.name === 'Alle AH Roomboter 250 gram')).toMatchObject({ listingId: null });
    const [found] = (await api.get('/api/search?q=kaki')).body.results;
    expect(offers.find((o) => o.name === 'AH Kaki fruit')).toMatchObject({ listingId: found.id });
    expect(found.offer).toMatchObject({ description: '2+2 gratis' });
  });
});

describe('Offer folder, Dirk recording', () => {
  const hak = aListing({ store: 'dirk', storeListingId: '112872', name: 'Hak Bonenmix', priceCents: 145, sizeText: '380 g' });

  it("stores Dirk's real week of aanbiedingen once, however often it runs, and puts an Offer on a catalogue Product", async () => {
    const { connector } = fakeDirk();
    const api = createTestApp({ now: NOW, listings: [hak], connectors: [connector] });
    await api.post('/api/catalogue/import');

    const first = await api.post('/api/offers/fetch');
    const second = await api.post('/api/offers/fetch');

    expect(first.body.folders).toEqual([{ store: 'dirk', ok: true, offers: expect.any(Number) }]);
    expect(second.body.folders).toEqual(first.body.folders);
    const offers = await folderOf(api);
    expect(offers.length).toBeGreaterThan(30);
    expect(offers.every((o) => o.store.code === 'dirk')).toBe(true);
    const [found] = (await api.get('/api/search?q=bonenmix')).body.results;
    expect(offers.find((o) => o.name === 'Hak Bonenmix')).toMatchObject({ listingId: found.id, description: 'EXTREEM GOEDKOOP voor 0.79' });
    expect(found.offer).toMatchObject({ mechanism: { kind: 'straight_price', priceCents: 79 }, onOffer: true });
    // A product the catalogue lacks is kept without a Listing.
    expect(offers.find((o) => o.name === 'Hak Mais')).toMatchObject({ listingId: null, url: 'https://www.dirk.nl/boodschappen/x/x/x/112870' });
  });
});

describe('Offer folder, Jumbo recording', () => {
  const leffe = aListing({
    store: 'jumbo',
    storeListingId: '538300PAK',
    name: 'Leffe Blond 0,0% Alc. Belgisch Abdijbier Blikken 6 x 33 cl',
    priceCents: 599,
  });
  const roerbakmix = aListing({ store: 'jumbo', storeListingId: '591512ZK', name: 'Jumbo Roerbakmix Provençaals 400 g', priceCents: 199, sizeText: '400 g' });

  it("stores Jumbo's real aanbiedingen, without Alleen online or delivery deals, once however often it runs", async () => {
    const { connector } = fakeJumbo();
    const api = createTestApp({ now: NOW, listings: [roerbakmix], connectors: [connector] });
    await api.post('/api/catalogue/import');

    const first = await api.post('/api/offers/fetch');
    const second = await api.post('/api/offers/fetch');

    expect(first.body.folders).toEqual([{ store: 'jumbo', ok: true, offers: expect.any(Number) }]);
    expect(second.body.folders).toEqual(first.body.folders);
    const offers = await folderOf(api);
    expect(offers.length).toBeGreaterThan(10);
    expect(offers.map((o) => o.name).filter((n) => /surimi|chocomel|bifi|blue band|grand marnier/i.test(n))).toEqual([]);
    expect(offers.find((o) => o.name === 'Welke biermerken zijn bij jouw Jumbo in de aanbieding?')).toMatchObject({ listingId: null });
    const [found] = (await api.get('/api/search?q=roerbakmix')).body.results;
    expect(offers.find((o) => o.name === 'Jumbo Roerbakmix Provençaals 400 g')).toMatchObject({ listingId: found.id });
    expect(found.offer).toMatchObject({ description: '2 voor 3,49', mechanism: { kind: 'n_for_price', count: 2, priceCents: 349 } });
  });

  it('applies a percentage off to the Listing it attaches to, since the folder itself has no shelf price', async () => {
    const { connector } = fakeJumbo();
    const api = createTestApp({ now: NOW, listings: [leffe], connectors: [connector] });
    await api.post('/api/catalogue/import');

    await api.post('/api/offers/fetch');

    const [found] = (await api.get('/api/search?q=leffe')).body.results;
    expect(found.offer).toMatchObject({ description: '25% korting', mechanism: { kind: 'straight_price', priceCents: 449 }, onOffer: true });
  });

  it('shows no Offer on a Listing whose folder text is no price (1,59 per 100 gram), though the folder lists it', async () => {
    const sukade = aListing({ store: 'jumbo', storeListingId: '58366KGR', name: 'Jumbo Rund Sukadelappen 3 Stuks ca. 525 g', priceCents: 899 });
    const { connector } = fakeJumbo();
    const api = createTestApp({ now: NOW, listings: [sukade], connectors: [connector] });
    await api.post('/api/catalogue/import');

    await api.post('/api/offers/fetch');

    const [found] = (await api.get('/api/search?q=sukadelappen')).body.results;
    expect(found.offer ?? null).toBeNull();
    expect((await folderOf(api)).find((o) => o.name.startsWith('Jumbo Rund Sukadelappen'))).toMatchObject({ listingId: found.id });
    expect((await api.get('/api/offers')).body.offers).toEqual([]);
  });
});

describe('Offer folder, Stores fail on their own', () => {
  it('a Dirk or Jumbo folder that cannot be read keeps its last folder and shows "Connector broken" for it only', async () => {
    const ah = new FakeConnector('ah').serveFolder([witlofVoor]);
    let dirkDown = false;
    let jumboDown = false;
    const dirk = fakeDirk(() => (dirkDown ? new Response('down', { status: 503 }) : new Response(readRecording('dirk-offers-by-section.json')))).connector;
    const jumbo = fakeJumbo((query) =>
      jumboDown && query.includes('OfferFolder') ? new Response('denied', { status: 403 }) : new Response(readRecording('jumbo-promotions.json')),
    ).connector;
    const api = createTestApp({ now: NOW, listings: [witlof], connectors: [ah, dirk, jumbo] });
    await api.post('/api/catalogue/import');
    const first = await api.post('/api/offers/fetch');
    const before = await folderOf(api);

    jumboDown = true;
    const jumboOnly = await api.post('/api/offers/fetch');

    expect(jumboOnly.body.folders).toEqual([
      { store: 'ah', ok: true, offers: 1 },
      first.body.folders[1],
      { store: 'jumbo', ok: false, error: 'Jumbo: HTTP 403' },
    ]);
    expect(await folderOf(api)).toEqual(before);
    expect(await brokenOf(api)).toEqual([expect.objectContaining({ store: { code: 'jumbo', name: 'Jumbo' } })]);

    dirkDown = true;
    const both = await api.post('/api/offers/fetch');
    expect(both.body.folders.map((f: { store: string; ok: boolean }) => [f.store, f.ok])).toEqual([
      ['ah', true],
      ['dirk', false],
      ['jumbo', false],
    ]);
    expect((await brokenOf(api)).map((b: { store: { code: string } }) => b.store.code).sort()).toEqual(['dirk', 'jumbo']);
    expect(await folderOf(api)).toEqual(before);

    dirkDown = false;
    jumboDown = false;
    await api.post('/api/offers/fetch');
    expect(await brokenOf(api)).toEqual([]);
  });
});
