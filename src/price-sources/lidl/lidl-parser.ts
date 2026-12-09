/**
 * Lidl's weekly offers page → Listings and Offers (Seam 2). Pure: no I/O, so it is tested against a
 * recorded real page. Each product card on the page carries its data as HTML-escaped JSON in a
 * `data-grid-data` attribute (research notes, connectors.md).
 *
 * `ians` are Lidl's article numbers, and the Baseline catalogue's Lidl ids are those same numbers.
 * So a card attaches to Listings by article number only: never by name, and a card whose number is
 * unknown to us attaches to nothing.
 *
 * Price fields, in `regionsPrices["1"]`:
 *   currentPrice            what everyone pays now. With `discount.deletedPrice` and an end date it
 *                           is an Offer, and the struck-through price is the shelf price. Without a
 *                           struck-through price it is just the price (also for a "price of the
 *                           week", labelled `Actie`, `4-pack`, `1 kilo`): no reduction is known.
 *                           An end date in the year 2200 means no end.
 *   currentLidlPlusPrice    the price with the Lidl Plus card → a tagged Offer.
 *   futureLidlPlusPrices    the same, announced for later; the Offer's window keeps it out until then.
 */
import { householdDay } from '../../features/catalogue/price-history.ts';
import { parsePackSize } from '../../features/catalogue/pack-size.ts';
import type { SourceListing, SourceOffer } from '../price-source.ts';

interface LidlPrice {
  price?: number;
  startDate?: string;
  endDate?: string;
  packaging?: { text?: string };
  variantsHaveDifferentPrices?: boolean;
  discount?: { deletedPrice?: number; discountText?: string; fromRecommendedPrice?: boolean };
}

interface LidlPlusPrice {
  price?: LidlPrice;
  highlightText?: string;
}

interface LidlCard {
  ians?: string[];
  fullTitle?: string;
  canonicalUrl?: string;
  /** The days (unix seconds) the card's goods are offered in the shops. */
  storeStartDate?: number;
  storeEndDate?: number;
  keyfacts?: { description?: string };
  regionsPrices?: Record<string, {
    currentPrice?: LidlPrice;
    currentLidlPlusPrice?: LidlPlusPrice;
    futureLidlPlusPrices?: Array<{ price?: LidlPlusPrice }>;
  }>;
}

export interface LidlParsed {
  listings: SourceListing[];
  offers: SourceOffer[];
}

/** Lidl NL has one price region on this page. */
const REGION = '1';
const NO_END_YEAR = '2200';

export function parseLidlOffersPage(html: string): LidlParsed {
  const listings: SourceListing[] = [];
  const offers: SourceOffer[] = [];
  const seen = new Set<string>();
  for (const [, attribute] of html.matchAll(/\sdata-grid-data="([^"]*)"/g)) {
    const card = JSON.parse(unescapeHtml(attribute!)) as LidlCard;
    const prices = card.regionsPrices?.[REGION];
    const current = prices?.currentPrice;
    // A card covering variants at different prices says nothing certain about any one of them.
    if (!current || typeof current.price !== 'number' || current.variantsHaveDifferentPrices) continue;

    const reduced = reduction(current);
    const priceCents = cents(reduced?.deletedPrice ?? current.price);
    for (const storeListingId of card.ians ?? []) {
      if (!/^\d+$/.test(storeListingId) || seen.has(storeListingId)) continue;
      seen.add(storeListingId);
      listings.push({
        store: 'lidl',
        storeListingId,
        // Lidl puts "- " before goods without a brand.
        name: (card.fullTitle ?? '').replace(/^-\s*/, '').trim(),
        priceCents,
        sizeText: sizeText(card, current),
        url: `https://www.lidl.nl${card.canonicalUrl ?? ''}`,
        // Card titles can drop the variant ("Gerardus bier" for the Tripel), so keep the known name.
        keepsCatalogueDetails: true,
      });

      const add = (price: LidlPrice, description: string, loyaltyCard: 'lidl_plus' | null) => {
        if (typeof price.price !== 'number' || cents(price.price) >= priceCents) return;
        const window = validity(card, price);
        if (!window) return;
        offers.push({
          listing: { store: 'lidl', storeListingId },
          mechanism: { kind: 'straight_price', priceCents: cents(price.price) },
          description,
          ...window,
          loyaltyCard,
        });
      };
      if (reduced) add(current, reduced.discountText ?? voor(current.price), null);
      for (const plus of [prices.currentLidlPlusPrice, ...(prices.futureLidlPlusPrices ?? []).map((f) => f.price)]) {
        if (!plus?.price) continue;
        // `highlightText` is a percentage, or a pack label ("1 kilo") that says nothing about the price.
        const percentage = /^-\d+%$/.test(plus.highlightText ?? '') ? plus.highlightText : undefined;
        add(plus.price, percentage ?? voor(plus.price.price), 'lidl_plus');
      }
    }
  }
  return { listings, offers };
}

/** The temporary reduction in the price, if there is one. */
function reduction(price: LidlPrice): { deletedPrice: number; discountText?: string } | undefined {
  const { deletedPrice, discountText, fromRecommendedPrice } = price.discount ?? {};
  // A struck-through recommended price was never Lidl's shelf price.
  if (typeof deletedPrice !== 'number' || fromRecommendedPrice) return undefined;
  if (!price.endDate || price.endDate.startsWith(NO_END_YEAR) || deletedPrice <= price.price!) return undefined;
  return { deletedPrice, discountText };
}

/** The days both the price and the card's time in the shops cover, so nothing counts too early. */
function validity(card: LidlCard, price: LidlPrice): { validFrom: string; validUntil: string } | undefined {
  if (!price.startDate || !price.endDate) return undefined;
  const day = (at: string | number) => householdDay(new Date(at));
  let validFrom = day(price.startDate);
  let validUntil = day(price.endDate);
  if (card.storeStartDate && day(card.storeStartDate * 1000) > validFrom) validFrom = day(card.storeStartDate * 1000);
  if (card.storeEndDate && day(card.storeEndDate * 1000) < validUntil) validUntil = day(card.storeEndDate * 1000);
  return validFrom <= validUntil ? { validFrom, validUntil } : undefined;
}

/**
 * The card's Pack size text: the packaging, else a pack label ("1 kilo"), else a key fact. Empty
 * when none of them is a readable size ("Per stuk", "4-pack"), so the known size stays.
 */
function sizeText(card: LidlCard, current: LidlPrice): string {
  const keyFacts = [...(card.keyfacts?.description ?? '').matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
  const candidates = [current.packaging?.text, current.discount?.discountText, ...keyFacts];
  return candidates.find((text) => text && parsePackSize(text))?.trim() ?? '';
}

function voor(euros: number | undefined): string {
  return `voor ${(euros ?? 0).toFixed(2)}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function unescapeHtml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? entity;
    return String.fromCodePoint(code[1]!.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
  });
}

function cents(euros: number): number {
  return Math.round(euros * 100);
}
