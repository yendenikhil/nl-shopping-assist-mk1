/**
 * Jumbo website GraphQL responses → Listings and Offers (Seam 2). Pure: no I/O, so it is tested
 * against recorded real responses. Reads `searchProducts { products }` and the aliased
 * `p0: product(sku)` shape the Connector uses to look Listings up (see ADR-0006). An
 * answer without data counts as a block (StoreBlockedError).
 *
 * Fields (recordings in test/recordings/jumbo-*.json):
 *   sku               the same id the Baseline catalogue has for Jumbo (`698702PAK`).
 *   price.price       the regular shelf price in euro cents → the Listing's price.
 *   price.promoPrice  the price of ONE item during a price promotion (25% korting, € korting),
 *                     null for multi-buys.
 *   promotions[]      `tags[].text` is Jumbo's only description of the mechanism ("1+1 gratis",
 *                     "2 voor 2,99", "25% korting"); `start`/`end` are day, Dutch month name, year.
 *
 * Promotions that do not change an item's price are no Offer: delivery deals ("Gratis bezorging",
 * "€ 3,00 bezorgkorting"), and promotions marked "Alleen online" (they do not apply in the shop).
 */
import { type FolderOffer, type OfferMechanism, type SourceListing, type SourceOffer, StoreBlockedError } from '../price-source.ts';
import { parseStoreJson } from '../store-answers.ts';

interface JumboDate {
  date: number;
  month: string;
  year: number;
}

interface JumboPromotion {
  tags?: Array<{ text?: string | null }> | null;
  start?: JumboDate | null;
  end?: JumboDate | null;
}

interface JumboProduct {
  sku?: string | null;
  title?: string | null;
  packSizeDisplay?: string | null;
  link?: string | null;
  price?: { price?: number | null; promoPrice?: number | null } | null;
  promotions?: JumboPromotion[] | null;
}

interface JumboResponse {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string }>;
}

export interface JumboParsed {
  listings: SourceListing[];
  offers: SourceOffer[];
}

export class JumboError extends Error {}

const MONTHS = [
  ['januari', 'january'],
  ['februari', 'february'],
  ['maart', 'march'],
  ['april'],
  ['mei', 'may'],
  ['juni', 'june'],
  ['juli', 'july'],
  ['augustus', 'august'],
  ['september'],
  ['oktober', 'october'],
  ['november'],
  ['december'],
];

export function parseJumboProducts(json: string): JumboParsed {
  const listings: SourceListing[] = [];
  const offers: SourceOffer[] = [];
  for (const product of readProducts(parseStoreJson(json, 'Jumbo') as JumboResponse)) {
    const listing = toListing(product);
    if (!listing) continue;
    listings.push(listing);
    const offer = toOffer(product, listing);
    if (offer) offers.push(offer);
  }
  return { listings, offers };
}

/** The products in a response; a sku Jumbo does not know comes back as null and is left out. */
function readProducts({ data, errors }: JumboResponse): JumboProduct[] {
  if (errors?.length) throw new JumboError(`Jumbo: ${errors.map((e) => e.message).join('; ')}`);
  if (!data) throw new StoreBlockedError('Jumbo: response has no data');
  const search = data.searchProducts as { products?: JumboProduct[] } | undefined;
  if (search) return search.products ?? [];
  const aliased = Object.values(data) as Array<JumboProduct | null>;
  if (aliased.length === 0) throw new StoreBlockedError('Jumbo: response has no products');
  return aliased.filter((p): p is JumboProduct => p !== null);
}

function toListing(product: JumboProduct): SourceListing | undefined {
  const priceCents = product.price?.price;
  if (!product.sku || !product.title || !priceCents || priceCents <= 0) return undefined;
  return {
    store: 'jumbo',
    storeListingId: product.sku,
    name: product.title,
    priceCents,
    sizeText: product.packSizeDisplay ?? '',
    url: `https://www.jumbo.com${product.link ?? `/producten/${product.sku}`}`,
  };
}

function toOffer(product: JumboProduct, listing: SourceListing): SourceOffer | undefined {
  for (const promotion of product.promotions ?? []) {
    const texts = (promotion.tags ?? []).map((tag) => clean(tag.text ?? '')).filter(Boolean);
    if (texts.some((text) => /alleen online/i.test(text))) continue;
    const validFrom = isoDay(promotion.start);
    const validUntil = isoDay(promotion.end);
    if (!validFrom || !validUntil) continue;
    const found = mechanism(texts, product.price?.promoPrice, listing.priceCents);
    if (!found) continue;
    return {
      listing: { store: 'jumbo', storeListingId: listing.storeListingId },
      mechanism: found.mechanism,
      description: found.description,
      validFrom,
      validUntil,
      loyaltyCard: null,
    };
  }
  return undefined;
}

/** Multi-buys are read from the tag text; a price promotion is read from `promoPrice`. */
function mechanism(
  texts: string[],
  promoPrice: number | null | undefined,
  regularCents: number,
): { mechanism: OfferMechanism; description: string } | undefined {
  const fromText = mechanismFromTags(texts);
  // A single "voor" price that is not below the shelf price is no reduction: never let it set a price.
  const raisesPrice = fromText?.mechanism.kind === 'straight_price' && fromText.mechanism.priceCents >= regularCents;
  if (fromText && !raisesPrice) return fromText;
  if (promoPrice && promoPrice > 0 && promoPrice < regularCents) {
    return { mechanism: { kind: 'straight_price', priceCents: promoPrice }, description: texts[0] ?? 'aanbieding' };
  }
  return undefined;
}

/** The mechanism the tag text itself spells out (a multi-buy, or "voor 1,99"); undefined for "25% korting" and the like. */
function mechanismFromTags(texts: string[]): { mechanism: OfferMechanism; description: string } | undefined {
  for (const text of texts) {
    const plus = /^(\d+)\s*\+\s*(\d+)\s*gratis$/i.exec(text);
    if (plus) return { mechanism: { kind: 'n_plus_m_free', buy: Number(plus[1]), free: Number(plus[2]) }, description: text };
    const half = /^(\d+)e\s+halve\s+prijs$/i.exec(text);
    if (half) return { mechanism: { kind: 'nth_item_percent_off', nth: Number(half[1]), percentOff: 50 }, description: text };
    const forPrice = /^(\d+)\s+voor\s+(?:€\s*)?(\d+)[,.](\d{2})$/i.exec(text);
    if (forPrice) {
      const priceCents = Number(forPrice[2]) * 100 + Number(forPrice[3]);
      return { mechanism: { kind: 'n_for_price', count: Number(forPrice[1]), priceCents }, description: text };
    }
    const single = /^voor\s+(?:€\s*)?(\d+)[,.](\d{2})$/i.exec(text);
    if (single) return { mechanism: { kind: 'straight_price', priceCents: Number(single[1]) * 100 + Number(single[2]) }, description: text };
  }
  return undefined;
}

/** Tags carry zero-width spaces and no-break spaces (`Gratis bezorging​`). */
function clean(text: string): string {
  return text.replace(/​/g, '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

function isoDay(date: JumboDate | null | undefined): string | undefined {
  if (!date) return undefined;
  const month = MONTHS.findIndex((names) => names.includes(date.month.toLowerCase())) + 1;
  if (month === 0) return undefined;
  return `${date.year}-${String(month).padStart(2, '0')}-${String(date.date).padStart(2, '0')}`;
}

interface JumboFolderPromotion {
  id?: string | null;
  title?: string | null;
  tags?: Array<{ text?: string | null }> | null;
  group?: string | null;
  hidden?: boolean | null;
  active?: boolean | null;
  start?: { iso?: string | null } | null;
  end?: { iso?: string | null } | null;
  url?: string | null;
  products?: Array<{ sku?: string | null; title?: string | null; link?: string | null } | null> | null;
}

/** `promotions.group` values of the public folder; the rest are delivery deals (`GeenBestelkosten`) and system promotions (`Nvt`: vouchers, repricing). */
const FOLDER_GROUPS = new Set(['Week', 'Seizoen']);

/**
 * Jumbo's `promotions` (the aanbiedingen page, every runtime) → the Offer folder (GLOSSARY: Offer
 * folder). A promotion is an aanbieding on a list of products; each product is its own Offer with
 * the promotion's text and dates. A promotion with no products is a group, kept for browsing with
 * its page. The folder carries no shelf price, so only what the tag spells out is a mechanism;
 * "25% korting" is text only (`mechanism: null`). Left out, as for Listings: promotions tagged
 * "Alleen online" and delivery deals ("Gratis bezorging", "€ 3,00 bezorgkorting"), and also
 * "Alleen in de slijterij" (a liquor store, like AH's Gall & Gall), hidden and inactive promotions.
 */
export function parseJumboFolder(json: string): FolderOffer[] {
  const { data, errors } = parseStoreJson(json, 'Jumbo') as {
    data?: { promotions?: Array<JumboFolderPromotion | null> | null } | null;
    errors?: Array<{ message: string }>;
  };
  if (errors?.length) throw new JumboError(`Jumbo: ${errors.map((e) => e.message).join('; ')}`);
  if (!data?.promotions) throw new StoreBlockedError('Jumbo: response has no promotions');
  const folder: FolderOffer[] = [];
  const seen = new Set<string>();
  const add = (offer: FolderOffer) => {
    const key = `${offer.storeListingId ?? offer.name}|${offer.description}|${offer.validFrom}|${offer.validUntil}`;
    if (seen.has(key)) return;
    seen.add(key);
    folder.push(offer);
  };
  for (const promotion of data.promotions) {
    if (!promotion || !FOLDER_GROUPS.has(promotion.group ?? '') || promotion.hidden || !promotion.active) continue;
    const texts = (promotion.tags ?? []).map((tag) => clean(tag.text ?? '')).filter(Boolean);
    if (texts.length === 0 || texts.some((text) => /alleen online|bezorg|slijterij/i.test(text))) continue;
    const validFrom = promotion.start?.iso?.slice(0, 10);
    const validUntil = promotion.end?.iso?.slice(0, 10);
    if (!validFrom || !validUntil || !promotion.title) continue;
    const found = mechanismFromTags(texts);
    const terms = {
      mechanism: found?.mechanism ?? null,
      description: found?.description ?? texts[0]!,
      validFrom,
      validUntil,
      loyaltyCard: null,
    };
    const listed = promotion.products ?? [];
    for (const product of listed) {
      if (!product?.sku || !product.title || product.title === '__MISSING_PRODUCT__') continue;
      const url = `https://www.jumbo.com${product.link ?? `/producten/${product.sku}`}`;
      add({ store: 'jumbo', storeListingId: product.sku, name: product.title, url, ...terms });
    }
    if (listed.length === 0) {
      add({ store: 'jumbo', name: promotion.title, url: promotion.url ? `https://www.jumbo.com${promotion.url}` : null, ...terms });
    }
  }
  return folder;
}
