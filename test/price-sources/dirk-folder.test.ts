// Seam 2: the Dirk Connector's Offer folder (the whole week's aanbiedingen) over a recorded real
// response (test/recordings/dirk-offers-by-section.json, fetched 2026-12-09, trimmed to 42 of the
// 180 offers). The transport is a fake fetch.
import { describe, expect, it } from 'vitest';
import { fakeDirk } from '../support/fake-dirk.ts';

describe('Dirk Offer folder', () => {
  it('reads the whole week in one request, for no product in particular', async () => {
    const { connector, sent } = fakeDirk();

    const folder = await connector.fetchOfferFolder();

    expect(folder.length).toBeGreaterThan(40);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://web-gateway.dirk.nl/graphql' });
    expect(sent[0]!.variables).toEqual({});
  });

  it('gives each product of an aanbieding its own Offer, with its link and the aanbieding dates', async () => {
    const { connector } = fakeDirk();

    const folder = await connector.fetchOfferFolder();

    expect(folder).toContainEqual({
      store: 'dirk',
      storeListingId: '112872',
      name: 'Hak Bonenmix',
      url: 'https://www.dirk.nl/boodschappen/x/x/x/112872',
      mechanism: { kind: 'straight_price', priceCents: 79 },
      description: 'EXTREEM GOEDKOOP voor 0.79',
      validFrom: '2026-12-09',
      validUntil: '2026-12-15',
      loyaltyCard: null,
    });
    // The same aanbieding covers every Hak product in it.
    expect(folder.filter((o) => o.name.startsWith('Hak ')).map((o) => o.storeListingId)).toEqual(
      expect.arrayContaining(['112872', '112880', '112881', '112871', '112870', '121235']),
    );
  });

  it("takes the price of each product, because one aanbieding can price its products differently", async () => {
    const { connector } = fakeDirk();

    const folder = await connector.fetchOfferFolder();

    const prices = new Set(folder.map((o) => (o.mechanism?.kind === 'straight_price' ? o.mechanism.priceCents : undefined)));
    expect(prices).toContain(716);
    expect(prices).toContain(179);
  });

  it('words an aanbieding without a banner as just the price, and keeps the weekend and non-food windows', async () => {
    const { connector } = fakeDirk();

    const folder = await connector.fetchOfferFolder();

    expect(folder.find((o) => o.storeListingId === '6354')?.description).toBe('voor 1.69');
    const windows = new Set(folder.map((o) => `${o.validFrom}..${o.validUntil}`));
    expect(windows).toContain('2026-12-11..2026-12-13');
    expect(windows).toContain('2026-12-06..2026-12-12');
  });

  it('has each Offer once, even when two aanbiedingen list the same product', async () => {
    const { connector } = fakeDirk();

    const folder = await connector.fetchOfferFolder();

    const keys = folder.map((o) => `${o.storeListingId}|${o.description}|${o.validFrom}|${o.validUntil}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('fails when Dirk refuses, so the caller keeps the last folder', async () => {
    const { connector } = fakeDirk(() => new Response('boom', { status: 503 }));

    await expect(connector.fetchOfferFolder()).rejects.toThrow(/HTTP 503/);
  });

  it('fails on a GraphQL error rather than returning an empty folder', async () => {
    const { connector } = fakeDirk(() => Response.json({ errors: [{ message: 'no such field' }] }));

    await expect(connector.fetchOfferFolder()).rejects.toThrow(/no such field/);
  });
});
