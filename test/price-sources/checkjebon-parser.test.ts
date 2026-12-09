// Seam 2: the Baseline catalogue parser. Raw recorded dataset in, Listings out. No network.
import { describe, expect, it } from 'vitest';
import { parseCheckjebonDataset } from '../../src/price-sources/checkjebon/checkjebon-parser.ts';
import { readRecording } from '../support/recordings.ts';

const recording = readRecording('checkjebon-sample.json');

describe('Checkjebon Baseline catalogue parser', () => {
  const listings = parseCheckjebonDataset(recording);
  const find = (store: string, name: string, sizeText?: string) =>
    listings.find(
      (l) => l.store === store && l.name === name && (sizeText === undefined || l.sizeText === sizeText),
    );

  it('yields one Listing per product entry for the five Stores', () => {
    const perStore = Object.fromEntries(
      ['ah', 'jumbo', 'lidl', 'dirk', 'vomar'].map((s) => [s, listings.filter((l) => l.store === s).length]),
    );
    expect(perStore).toEqual({ ah: 40, jumbo: 40, lidl: 40, dirk: 40, vomar: 24 });
  });

  it('keeps name, price in cents, raw size string and product URL', () => {
    expect(find('ah', 'Campina Botergoud gezouten roomboter')).toEqual({
      store: 'ah',
      storeListingId: 'wi138503',
      name: 'Campina Botergoud gezouten roomboter',
      priceCents: 475,
      sizeText: '250 g',
      url: 'https://www.ah.nl/producten/product/wi138503/campina-botergoud-gezouten-roomboter',
    });
  });

  it('keeps an empty size string as-is', () => {
    expect(find('jumbo', 'Campina Botergoud Gezouten Roomboter 250 g')?.sizeText).toBe('');
  });

  it('reads integer prices as whole euros', () => {
    expect(find('ah', 'Ten Cate 3x 2-pack t-shirt wit S')?.priceCents).toBe(4900);
  });

  it('rounds float prices to whole cents', () => {
    // 0.01 and 19.55 are not exact in binary floating point.
    expect(find('lidl', 'Calvé sauzen display')?.priceCents).toBe(1);
    expect(find('ah', 'Coca-Cola Zero sugar tray')?.priceCents).toBe(1955);
  });

  it('derives a stable store listing id from each Store link format', () => {
    // Jumbo: SKU number + packaging suffix; same number with another suffix is another pack.
    expect(find('jumbo', 'Campina Halfvolle Melk 1L Pak')?.storeListingId).toBe('698702PAK');
    expect(find('jumbo', 'Campina Halfvolle Melk 6 x 1L Pak')?.storeListingId).toBe('698702DSL');
    // Vomar: the trailing number; the category prefix may change.
    expect(find('vomar', 'Coca cola zero gekoeld 375ml')?.storeListingId).toBe('143795');
    // Dirk and Lidl: the whole value.
    expect(find('dirk', 'Calvé Pindakaas', '650 g')?.storeListingId).toBe('44287');
    expect(find('lidl', 'Campina halfv. melk')?.storeListingId).toBe('8127604');
  });

  it('gives every Listing a unique id within its Store', () => {
    const keys = listings.map((l) => `${l.store}/${l.storeListingId}`);
    expect(new Set(keys).size).toBe(listings.length);
  });

  it('ignores Stores that are out of scope', () => {
    const dataset = JSON.stringify([
      { n: 'plus', u: 'https://plus.example/', c: 'PLUS', i: '', d: [{ n: 'Melk', l: '1', p: 1, s: '1 l' }] },
      { n: 'ah', u: 'https://ah.example/', c: 'AH', i: '', d: [{ n: 'Melk', l: 'wi1/melk', p: 1, s: '1 l' }] },
    ]);
    expect(parseCheckjebonDataset(dataset).map((l) => l.store)).toEqual(['ah']);
  });

  it('rejects a dataset that is not in the expected shape', () => {
    expect(() => parseCheckjebonDataset('{"not":"an array"}')).toThrow();
    expect(() => parseCheckjebonDataset('[{"n":"ah","u":"x","d":[{"n":"Melk"}]}]')).toThrow();
  });
});
