// Seam 2: the Jumbo Connector's Offer folder (the whole week's aanbiedingen) over a recorded real
// response (test/recordings/jumbo-promotions.json, fetched 2026-12-09, trimmed to 19 of the 399
// promotions and at most 4 products each). The transport is a fake fetch; ADR-0005 applies.
import { describe, expect, it } from 'vitest';
import { JUMBO_HEADERS } from '../../src/price-sources/jumbo/jumbo-connector.ts';
import { fakeJumbo } from '../support/fake-jumbo.ts';

describe('Jumbo Offer folder', () => {
  it("reads the whole folder in one request, with exactly ADR-0005's headers and no page walk", async () => {
    const { connector, sent } = fakeJumbo();

    await connector.fetchOfferFolder();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://www.jumbo.com/api/graphql' });
    expect(sent[0]!.headers).toBe(JUMBO_HEADERS);
  });

  it('gives each product of an aanbieding its own Offer, with its link and the aanbieding dates', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    expect(folder).toContainEqual({
      store: 'jumbo',
      storeListingId: '591512ZK',
      name: 'Jumbo Roerbakmix Provençaals 400 g',
      url: 'https://www.jumbo.com/producten/jumbo-roerbakmix-provencaals-400-g-591512ZK',
      mechanism: { kind: 'n_for_price', count: 2, priceCents: 349 },
      description: '2 voor 3,49',
      validFrom: '2026-12-09',
      validUntil: '2026-12-13',
      loyaltyCard: null,
    });
  });

  it('reads the mechanism from the tag text: 1+1, 2+1, 2e halve prijs, N voor, voor', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const byText = (text: string) => folder.find((o) => o.description === text)?.mechanism;
    expect(byText('1+1 gratis')).toEqual({ kind: 'n_plus_m_free', buy: 1, free: 1 });
    expect(byText('2+1 gratis')).toEqual({ kind: 'n_plus_m_free', buy: 2, free: 1 });
    expect(byText('2 voor 3,49')).toEqual({ kind: 'n_for_price', count: 2, priceCents: 349 });
    expect(byText('voor 9,99')).toEqual({ kind: 'straight_price', priceCents: 999 });
    // Not seen on a product in the recording (only on a group), so check the group's text too.
    expect(folder.find((o) => o.description === '2e halve prijs')?.mechanism).toEqual({
      kind: 'nth_item_percent_off',
      nth: 2,
      percentOff: 50,
    });
  });

  it('keeps a percentage or amount off as text only: the folder has no shelf price to apply it to', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const leffe = folder.filter((o) => o.name.startsWith('Leffe'));
    expect(leffe.length).toBeGreaterThan(0);
    for (const offer of leffe) expect(offer).toMatchObject({ mechanism: null, description: '25% korting' });
    expect(folder.find((o) => o.description === '1,59 per 100 gram')).toMatchObject({ mechanism: null });
  });

  it('keeps an Offer for the shop ("Alleen in de winkel") and one with a 5-for price', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    expect(folder.find((o) => o.name.startsWith('Jumbo Mini Donuts'))).toMatchObject({ description: '50% korting' });
    expect(folder.find((o) => o.description === '5 voor 10,00')?.mechanism).toEqual({ kind: 'n_for_price', count: 5, priceCents: 1000 });
  });

  it('keeps next week\'s Offers, with their own dates, for when they run', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const nextWeek = folder.filter((o) => o.validFrom === '2026-12-14');
    expect(nextWeek.length).toBeGreaterThan(0);
    expect(nextWeek[0]).toMatchObject({ validUntil: '2026-12-20', description: '1+1 gratis' });
  });

  it('keeps a group without products for browsing, with its page', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const group = folder.find((o) => o.name === 'Welke biermerken zijn bij jouw Jumbo in de aanbieding?');
    expect(group).toEqual({
      store: 'jumbo',
      name: 'Welke biermerken zijn bij jouw Jumbo in de aanbieding?',
      url: 'https://www.jumbo.com/acties/bieraanbieding',
      mechanism: { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 },
      description: '2e halve prijs',
      validFrom: '2026-02-04',
      validUntil: '2026-12-30',
      loyaltyCard: null,
    });
    expect(group).not.toHaveProperty('storeListingId');
  });

  it('leaves out "Alleen online" Offers, however the tag is worded', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const names = folder.map((o) => o.name);
    expect(names.filter((n) => /surimi|chocomel|fristi/i.test(n))).toEqual([]);
  });

  it('leaves out delivery deals, liquor-store Offers, hidden system promotions and a product Jumbo no longer has', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const texts = folder.map((o) => o.description);
    expect(texts.filter((t) => /bezorg/i.test(t))).toEqual([]);
    expect(folder.map((o) => o.name).filter((n) => /Grand Marnier|Verjaardag|IJslandse gerookte zalm|BiFi|Blue Band|__MISSING/.test(n))).toEqual([]);
    expect(folder.find((o) => o.storeListingId === '58366KGR')).toBeDefined();
    expect(folder.filter((o) => o.name === '__MISSING_PRODUCT__')).toEqual([]);
  });

  it('has each Offer once', async () => {
    const { connector } = fakeJumbo();

    const folder = await connector.fetchOfferFolder();

    const keys = folder.map((o) => `${o.storeListingId ?? o.name}|${o.description}|${o.validFrom}|${o.validUntil}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('fails on a block or challenge, so the caller keeps the last folder', async () => {
    await expect(fakeJumbo(() => new Response('denied', { status: 403 })).connector.fetchOfferFolder()).rejects.toThrow(/HTTP 403/);
    await expect(fakeJumbo(() => new Response('<html>challenge</html>')).connector.fetchOfferFolder()).rejects.toThrow(/not JSON/);
    await expect(
      fakeJumbo(() => Response.json({ errors: [{ message: 'Cannot query field' }] })).connector.fetchOfferFolder(),
    ).rejects.toThrow(/Cannot query field/);
  });
});
