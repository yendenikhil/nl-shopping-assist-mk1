// Seam 2: the AH Connector's Offer folder (the whole Bonus week) over recorded real responses
// (test/recordings/ah-bonus-*.json, fetched 2026-12-09). The transport is a fake fetch.
import { describe, expect, it } from 'vitest';
import { fakeAhFolder as fakeAh } from '../support/fake-ah-folder.ts';

describe('AH Offer folder', () => {
  it('reads the whole national Bonus week from the folder sections, not only products asked for', async () => {
    const { connector, urls } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    expect(folder.length).toBeGreaterThan(10);
    // National category sections only: no spotlight copy, no AHONLINE, Gall & Gall or Etos.
    const sections = urls.filter((u) => u.includes('/bonuspage/v2/section'));
    expect(sections.length).toBeGreaterThan(10);
    for (const section of sections) expect(section).toContain('promotionType=NATIONAL');
    expect(urls.filter((u) => /AHONLINE|GALL|ETOS|spotlight/.test(u))).toEqual([]);
  });

  it('a product in the folder is an Offer on that product, with its link and dates', async () => {
    const { connector } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    expect(folder).toContainEqual({
      store: 'ah',
      storeListingId: 'wi197314',
      name: 'AH Kaki fruit',
      url: 'https://www.ah.nl/producten/product/wi197314',
      mechanism: { kind: 'n_plus_m_free', buy: 2, free: 2 },
      description: '2+2 gratis',
      validFrom: '2026-12-07',
      validUntil: '2026-12-13',
      loyaltyCard: 'bonuskaart',
    });
  });

  it('a group without a product list is an Offer without a product, for browsing', async () => {
    const { connector } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    const roomboter = folder.find((o) => o.name === 'Alle AH Roomboter 250 gram');
    expect(roomboter).toEqual({
      store: 'ah',
      name: 'Alle AH Roomboter 250 gram',
      url: null,
      mechanism: { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 },
      description: '2e halve prijs',
      validFrom: '2026-12-07',
      validUntil: '2026-12-13',
      loyaltyCard: 'bonuskaart',
    });
    expect(roomboter).not.toHaveProperty('storeListingId');
  });

  it('keeps a group whose reduction has no mechanism (a percentage with no shelf price) as text only', async () => {
    const { connector } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    const ahGroups = folder.filter((o) => o.storeListingId === undefined);
    expect(ahGroups.some((o) => o.mechanism === null && o.description !== '')).toBe(true);
  });

  it('leaves out online-only Offers, in groups and products alike', async () => {
    const { connector } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    const names = folder.map((o) => o.name);
    expect(names).toContain('AH Biologisch knijpfruit');
    expect(names.filter((n) => n.startsWith('Online only'))).toEqual([]);
  });

  it('leaves out labels that reduce nothing (Feestfavoriet)', async () => {
    const { connector } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    expect(folder.map((o) => o.description.toLowerCase()).filter((d) => d.includes('feest'))).toEqual([]);
  });

  it('has each Offer once, however many sections list it', async () => {
    const { connector } = fakeAh();

    const folder = await connector.fetchOfferFolder();

    const keys = folder.map((o) => `${o.storeListingId ?? o.name}|${o.description}|${o.validFrom}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is polite: one request at a time, at least 1 second apart', async () => {
    const { connector, times } = fakeAh();

    await connector.fetchOfferFolder();

    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(1000);
  });

  it('fails when AH refuses a section, so the caller keeps the last folder', async () => {
    const { connector } = fakeAh({ failSectionsWith: 500 });

    await expect(connector.fetchOfferFolder()).rejects.toThrow(/HTTP 500/);
  });
});
