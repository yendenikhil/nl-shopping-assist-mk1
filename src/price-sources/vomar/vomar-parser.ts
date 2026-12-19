/**
 * Vomar website API responses → Listings (Seam 2). Pure: no I/O, so it is tested against recorded
 * real responses. `price` is in euros; `contents` and `unit` together are the Pack size. Vomar
 * gives no Offers. An answer without the expected data counts as a block (StoreBlockedError).
 */
import { type SourceListing, StoreBlockedError } from '../price-source.ts';
import { parseStoreJson } from '../store-answers.ts';

/** One main group of the range, as the products endpoint asks for it. */
export interface VomarMainGroup {
  department: number;
  mainGroup: number;
}

interface VomarProduct {
  articleNumber?: number;
  description?: string | null;
  contents?: string | null;
  unit?: string | null;
  price?: number | null;
}

/** The department list → every main group in it. */
export function parseVomarDepartments(json: string): VomarMainGroup[] {
  const { departments } = parseStoreJson(json, 'Vomar') as {
    departments?: Array<{ departmentNumber: number; mainGroups: Array<{ mainGroupNumber: number }> }>;
  };
  const groups = (departments ?? []).flatMap((d) =>
    d.mainGroups.map((g) => ({ department: d.departmentNumber, mainGroup: g.mainGroupNumber })),
  );
  if (groups.length === 0) throw new StoreBlockedError('Vomar: the department list holds no main groups');
  return groups;
}

/** A main group's products. The endpoint has no pages, so a short answer is an error. */
export function parseVomarProducts(json: string): SourceListing[] {
  const { products, total } = parseStoreJson(json, 'Vomar') as { products?: VomarProduct[]; total?: number };
  if (!Array.isArray(products)) throw new StoreBlockedError('Vomar: the answer holds no products');
  if (products.length !== total) throw new Error(`Vomar: a main group answered ${products.length} of ${total} products`);
  return products.flatMap((product) => toListing(product) ?? []);
}

/** One product asked for by its article number; null when it has no name or price. */
export function parseVomarProduct(json: string): SourceListing | null {
  const product = parseStoreJson(json, 'Vomar') as VomarProduct;
  if (typeof product.articleNumber !== 'number') throw new StoreBlockedError('Vomar: the answer holds no product');
  return toListing(product);
}

function toListing({ articleNumber, description, contents, unit, price }: VomarProduct): SourceListing | null {
  if (!description?.trim() || typeof price !== 'number' || price <= 0) return null;
  return {
    store: 'vomar',
    storeListingId: String(articleNumber),
    name: description.trim(),
    priceCents: Math.round(price * 100),
    sizeText: contents && unit ? `${contents} ${unit}` : '',
    // The website redirects this to the product's own page.
    url: `https://www.vomar.nl/producten/x/x/x/${articleNumber}`,
  };
}
