/**
 * Jumbo website GraphQL responses → Listings and Offers (Seam 2). Pure: no I/O, so it is tested
 * against recorded real responses. Reads `searchProducts { products }` and the aliased
 * `p0: product(sku)` shape the Connector uses to look Listings up (see ADR-0005).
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
import type { OfferMechanism, SourceListing, SourceOffer } from '../price-source.ts';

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
  for (const product of readProducts(JSON.parse(json) as JumboResponse)) {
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
  if (!data) throw new JumboError('Jumbo: response has no data');
  const search = data.searchProducts as { products?: JumboProduct[] } | undefined;
  if (search) return search.products ?? [];
  const aliased = Object.values(data) as Array<JumboProduct | null>;
  if (aliased.length === 0) throw new JumboError('Jumbo: response has no products');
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
  }
  if (promoPrice && promoPrice > 0 && promoPrice < regularCents) {
    return { mechanism: { kind: 'straight_price', priceCents: promoPrice }, description: texts[0] ?? 'aanbieding' };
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
