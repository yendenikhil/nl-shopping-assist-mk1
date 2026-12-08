/**
 * Parses the Checkjebon `supermarkets.json` dataset (the Baseline catalogue, ADR-0001).
 * Shape: an array of { n: store code, u: base URL, c: display name, i: logo, d: products },
 * each product { n: name, l: link/id, p: price in EUR, s: size string }.
 * Format notes: docs in the README and the research notes behind ticket #8.
 */
import { isStoreCode, type StoreCode } from '../../stores.ts';
import type { SourceListing } from '../price-source.ts';

export function parseCheckjebonDataset(json: string): SourceListing[] {
  const data: unknown = JSON.parse(json);
  if (!Array.isArray(data)) throw new Error('Checkjebon dataset: expected a top-level array of Stores');

  const listings: SourceListing[] = [];
  for (const store of data) {
    if (!isRecord(store) || typeof store.n !== 'string') {
      throw new Error('Checkjebon dataset: Store entry without a code');
    }
    if (!isStoreCode(store.n)) continue;
    const storeCode = store.n;
    const baseUrl = requireString(store.u, `${storeCode} base URL`);
    if (!Array.isArray(store.d)) throw new Error(`Checkjebon dataset: ${storeCode} has no product array`);

    for (const product of store.d) {
      if (!isRecord(product)) throw new Error(`Checkjebon dataset: ${storeCode} product is not an object`);
      const link = requireString(product.l, `${storeCode} product link`);
      const price = product.p;
      if (typeof price !== 'number' || !Number.isFinite(price)) {
        throw new Error(`Checkjebon dataset: ${storeCode} product ${link} has no numeric price`);
      }
      listings.push({
        store: storeCode,
        storeListingId: canonicalListingId(storeCode, link),
        name: requireString(product.n, `${storeCode} product name`),
        priceCents: Math.round(price * 100),
        sizeText: requireString(product.s, `${storeCode} product size`),
        url: baseUrl + link,
      });
    }
  }
  return listings;
}

/** The stable part of each Store's link format; slugs and category prefixes may change. */
const CANONICAL_ID_PATTERNS: Partial<Record<StoreCode, RegExp>> = {
  ah: /^(wi\d+)/, // wi208300/campina-halfvolle-melk
  jumbo: /(\d+[A-Z]+)$/, // campina-halfvolle-melk-1l-pak-698702PAK
  vomar: /(\d+)$/, // voorraadkast/x/x/117267
};

function canonicalListingId(store: StoreCode, link: string): string {
  return CANONICAL_ID_PATTERNS[store]?.exec(link)?.[1] ?? link;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requireString(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new Error(`Checkjebon dataset: missing ${what}`);
  return value;
}
