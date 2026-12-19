import { describe, expect, it } from 'vitest';
import { parseVomarDepartments, parseVomarProduct, parseVomarProducts } from '../../src/price-sources/vomar/vomar-parser.ts';
import { readRecording } from '../support/recordings.ts';

describe('Vomar parser', () => {
  it('lists every main group of the recorded department list', () => {
    expect(parseVomarDepartments(readRecording('vomar-departments.json'))).toEqual([
      { department: 10, mainGroup: 100 },
      { department: 10, mainGroup: 101 },
      { department: 40, mainGroup: 404 },
    ]);
  });

  it("reads a main group's products: article number, name, price in cents, Pack size and link", () => {
    expect(parseVomarProducts(readRecording('vomar-products-main-group.json'))).toEqual([
      {
        store: 'vomar',
        storeListingId: '134980',
        name: 'Finess Servetten Wit 2 Laags',
        priceCents: 98,
        sizeText: '50 stuks',
        url: 'https://www.vomar.nl/producten/x/x/x/134980',
      },
      expect.objectContaining({ storeListingId: '135413', priceCents: 98, sizeText: '100 stuks' }),
    ]);
  });

  it('reads one product by itself', () => {
    expect(parseVomarProduct(readRecording('vomar-product.json'))).toMatchObject({
      storeListingId: '118213',
      name: 'Brinta Havermout',
      priceCents: 239,
      sizeText: '450 gram',
    });
  });

  it('leaves out a product without a name or a price', () => {
    const answer = JSON.stringify({
      products: [
        { articleNumber: 306956, description: null, contents: null, unit: null, price: 1.29 },
        { articleNumber: 1, description: 'Zonder prijs', contents: '1', unit: 'liter', price: null },
        { articleNumber: 2, description: 'Los', contents: null, unit: null, price: 0.5 },
      ],
      total: 3,
    });

    expect(parseVomarProducts(answer)).toEqual([expect.objectContaining({ storeListingId: '2', sizeText: '' })]);
  });

  it('refuses a main group answered only in part', () => {
    const answer = JSON.stringify({ products: [], total: 40 });

    expect(() => parseVomarProducts(answer)).toThrow('0 of 40');
  });
});
