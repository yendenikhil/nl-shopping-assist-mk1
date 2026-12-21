/**
 * Products and Matches (GLOSSARY, ADR-0002). Every Listing that is not a Store brand item
 * belongs to exactly one Product, and a Product has at most one Listing per Store.
 *
 * `matchUnmatchedListings` runs after each Catalogue refresh. Each new Listing is compared with
 * the Products of the same brand that have no Listing at its Store yet:
 * - same EAN, or a verdict passing `isAutoLink` → it joins that Product (an 'auto' Match);
 * - otherwise it founds a new Product, and if the best candidate scored at least
 *   REVIEW_THRESHOLD a 'pending' Match to that candidate waits for the user (#15).
 * Matching decides for the Installation, from Store data alone (ADR-0011): what a Household
 * confirms or rejects is its own pairs and never changes these Products. A Listing keeps its Product
 * on later refreshes.
 */
import type { Database } from '../../db/database.ts';
import { effectiveListingIds, effectiveListings, effectiveProductId } from '../catalogue/effective-products.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import { type Listing, RETIRED_ID_PREFIX, setListingProduct } from '../catalogue/listings.ts';
import { soldNowCheck } from '../catalogue/products.ts';
import { isStoreCode, type StoreCode } from '../../stores.ts';
import { fuzzyMatcher } from './fuzzy-matcher.ts';
import { isAutoLink, type MatchableListing, type Matcher, type MatchVerdict, REVIEW_THRESHOLD } from './matcher.ts';

export interface MatchingResult {
  /** Listings that joined an existing Product automatically. */
  linked: number;
  /** New Products founded. */
  products: number;
  /** Matches queued for the user's review. */
  pending: number;
}

interface ListingForMatching extends MatchableListing {
  id: number;
}

interface ProductInMemory {
  id: number;
  listings: ListingForMatching[];
  stores: Set<StoreCode>;
}

/** A new, empty Product; Matching is the only area that creates Products. Returns its id. */
export function createProduct(db: Database, brand: string, goodKey: string, createdAt: string): number {
  return Number(
    db.prepare('INSERT INTO products (brand, good_key, created_at) VALUES (?, ?, ?)').run(brand, goodKey, createdAt).lastInsertRowid,
  );
}

export function matchUnmatchedListings(db: Database, now: Date, matcher: Matcher = fuzzyMatcher): MatchingResult {
  const createdAt = now.toISOString();
  const result: MatchingResult = { linked: 0, products: 0, pending: 0 };
  const byBrand = new Map<string, ProductInMemory[]>();
  const byEan = new Map<string, ProductInMemory>();
  const products = new Map<number, ProductInMemory>();

  const remember = (product: ProductInMemory, listing: ListingForMatching, brand: string) => {
    product.listings.push(listing);
    product.stores.add(listing.store);
    if (listing.ean && !byEan.has(listing.ean)) byEan.set(listing.ean, product);
    if (!products.has(product.id)) {
      products.set(product.id, product);
      byBrand.set(brand, [...(byBrand.get(brand) ?? []), product]);
    }
  };

  // A Listing kept from Lidl takes no part: nothing is compared with it.
  const matched = db
    .prepare(
      `SELECT l.id, l.store, l.name, l.size_text, l.ean, l.product_id, p.brand
       FROM listings l JOIN products p ON p.id = l.product_id
       WHERE l.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%' ORDER BY l.id`,
    )
    .all() as unknown as Array<ListingRow & { product_id: number; brand: string }>;
  for (const row of matched.filter((r) => isStoreCode(r.store))) {
    const product = products.get(row.product_id) ?? { id: row.product_id, listings: [], stores: new Set() };
    remember(product, toMatchable(row), row.brand);
  }

  const unmatched = db
    .prepare('SELECT id, store, name, size_text, ean FROM listings WHERE product_id IS NULL ORDER BY id')
    .all() as unknown as ListingRow[];
  const insertMatch = db.prepare(
    `INSERT INTO matches (listing_id, product_id, status, score, differences, created_at)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (listing_id, product_id) DO NOTHING`,
  );

  for (const row of unmatched.filter((r) => isStoreCode(r.store))) {
    const listing = toMatchable(row);
    const features = matcher.read(listing);
    if (!features) continue; // Store brand item: never matched.

    const open = (product: ProductInMemory | undefined): product is ProductInMemory =>
      product !== undefined && !product.stores.has(listing.store);

    const sameEan = listing.ean ? byEan.get(listing.ean) : undefined;
    let best: { product: ProductInMemory; verdict: MatchVerdict } | undefined;
    if (open(sameEan)) {
      best = { product: sameEan, verdict: { score: 1, differences: [] } };
    } else {
      for (const product of (byBrand.get(features.brand) ?? []).filter(open)) {
        const verdict = verdictAgainst(matcher, listing, product);
        if (!best || rank(verdict) > rank(best.verdict)) best = { product, verdict };
      }
    }

    if (best && isAutoLink(best.verdict)) {
      setListingProduct(db, listing.id, best.product.id);
      insertMatch.run(listing.id, best.product.id, 'auto', best.verdict.score, '[]', createdAt);
      remember(best.product, listing, features.brand);
      result.linked++;
      continue;
    }

    const productId = createProduct(db, features.brand, features.goodKey, createdAt);
    setListingProduct(db, listing.id, productId);
    remember({ id: productId, listings: [], stores: new Set() }, listing, features.brand);
    result.products++;
    if (best && best.verdict.score >= REVIEW_THRESHOLD) {
      const differences = JSON.stringify(best.verdict.differences);
      insertMatch.run(listing.id, best.product.id, 'pending', best.verdict.score, differences, createdAt);
      result.pending++;
    }
  }
  return result;
}

/** A Listing must match every Listing of the Product: the lowest score, and every difference found. */
function verdictAgainst(matcher: Matcher, listing: MatchableListing, product: ProductInMemory): MatchVerdict {
  const verdicts = product.listings.map((other) => matcher.compare(listing, other));
  const differences = verdicts.flatMap((v) => v.differences);
  return {
    score: Math.min(...verdicts.map((v) => v.score)),
    differences: differences.filter((d, i) => differences.findIndex((e) => e.kind === d.kind) === i),
  };
}

/** Auto-linkable candidates first, then by score. */
function rank(verdict: MatchVerdict): number {
  return (isAutoLink(verdict) ? 1 : 0) + verdict.score;
}

interface ListingRow {
  id: number;
  store: StoreCode;
  name: string;
  size_text: string;
  ean: string | null;
}

function toMatchable(row: ListingRow): ListingForMatching {
  return { id: row.id, store: row.store, name: row.name, sizeText: row.size_text, ean: row.ean };
}

/** Search results grouped by Product: one group per Product, holding all its Listings. */
export interface ProductGroup {
  /** The Household's Product (shared Matches and its own pairs); null for a Store brand item's Listing, which is never matched and forms a group on its own. */
  productId: number | null;
  /** The name of the group's best-ranked Listing. */
  name: string;
  /** Cheapest first; includes the Product's Listings that did not themselves match the search. */
  listings: Listing[];
  /** Every Listing of the Product, even those no longer shown (one kept from Lidl, a Listing no longer sold). */
  listingIds: number[];
}

/** Groups ranked Listings by the Household's Product, in the order each Product first appears. */
export function groupByProduct(db: Database, household: number, ranked: readonly Listing[]): ProductGroup[] {
  const sold = soldNowCheck(db);
  const stores = storesInUse(db, household);
  const groups: ProductGroup[] = [];
  const seen = new Set<number>();
  for (const listing of ranked) {
    if (listing.productId === null) {
      groups.push({ productId: null, name: listing.name, listings: [listing], listingIds: [listing.id] });
      continue;
    }
    const ids = effectiveListingIds(db, household, listing.id);
    if (seen.has(ids[0]!)) continue;
    seen.add(ids[0]!);
    const listings = effectiveListings(db, household, listing.id).filter((l) => sold(l) && stores.includes(l.store.code));
    groups.push({
      productId: effectiveProductId(db, household, listing.id),
      name: listing.name,
      listings: listings.length > 0 ? listings : [listing],
      listingIds: ids,
    });
  }
  return groups;
}
