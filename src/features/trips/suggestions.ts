/**
 * Suggestions: the comparison engine's third stage. After each Item has its assigned option, a
 * suggestion proposes buying it another way that saves money: a larger Pack size (GLOSSARY:
 * Upsize suggestion), or the larger quantity a multi-buy Offer needs.
 *
 * Every suggestion has a stable `id` (`<kind>-<subject>`: `upsize-42` for Product 42,
 * `multibuy-2` for taking 2 of the Item). The
 * shopper accepts it for this Trip only (stored on the Trip, applied when the Trip's Items are
 * loaded) or rejects it, which is remembered on the Item: an id in `EngineItem.rejectedSuggestions`
 * is never suggested again. Pure, like the rest of the engine.
 */
import type { Listing } from '../catalogue/listings.ts';
import { STORE_CODES } from '../../stores.ts';
import type { OfferMechanism } from '../../price-sources/price-source.ts';
import type { Offer } from '../offers/offers.ts';
import type { EngineItem, Option } from './comparison-engine.ts';

export type SuggestionKind = 'upsize' | 'multibuy';

export interface Suggestion {
  /** Stable across Validations, so a rejection can be remembered: `upsize-<productId>`, `multibuy-<quantity>`. */
  id: string;
  kind: SuggestionKind;
  /** The option the Item would take instead. */
  option: Option;
  /** How many the Item would buy: its own quantity, or more for a multi-buy Offer. */
  quantity: number;
  /** What the shopper saves by taking it, in cents. */
  savingsCents: number;
}

/** A suggestion needs a Unit price at least this much lower ... */
export const SUGGESTION_MIN_UNIT_PRICE_DROP = 0.15;
/** ... and must save at least this many cents. */
export const SUGGESTION_MIN_SAVINGS_CENTS = 50;

/**
 * Every suggestion for an Item assigned to `assigned`, minus the ones the shopper rejected.
 * `offers` are the running Offers by Listing id; `atQuantity` gives the option the Trip would
 * assign the Item if it bought that many.
 */
export function suggestionsFor(
  item: EngineItem,
  assigned: Option,
  offers: ReadonlyMap<number, readonly Offer[]>,
  atQuantity: (quantity: number) => Option | undefined,
  atProduct: (listings: readonly Listing[]) => Option | undefined,
): Suggestion[] {
  return [upsizeSuggestion(item, assigned, atProduct), multibuySuggestion(item, assigned, offers, atQuantity)].filter(
    (suggestion): suggestion is Suggestion => suggestion !== undefined,
  );
}

export function upsizeSuggestionId(productId: number): string {
  return `upsize-${productId}`;
}

/** The Product id an Upsize suggestion's id names, or undefined for another kind. */
export function upsizedProductId(suggestionId: string): number | undefined {
  const match = /^upsize-(\d+)$/.exec(suggestionId);
  return match ? Number(match[1]) : undefined;
}

/**
 * A larger Pack size of the same good whose Unit price is at least 15% lower and which saves at
 * least €0.50 over buying the same amount at the assigned option's Unit price. When several
 * qualify, the one saving most. Only for a compared Product's chosen option: a Store brand item
 * is never compared, and a fallback is already a compromise.
 *
 * The option is what the Trip would assign if the larger Product replaced the Item's own
 * (`atProduct`), so it respects the Trip's excluded Stores, rejected options and Store cap, and
 * taking the suggestion never leaves the Item not matched.
 */
function upsizeSuggestion(
  item: EngineItem,
  assigned: Option,
  atProduct: (listings: readonly Listing[]) => Option | undefined,
): Suggestion | undefined {
  const current = assigned.listing.packSize;
  if (item.kind !== 'product' || assigned.product !== 'chosen' || !current) return undefined;
  const rejected = item.rejectedSuggestions ?? new Set<string>();
  /** Effective price per base unit (g, ml, piece) of the assigned option. */
  const currentPerUnit = assigned.effectivePriceCents / current.amount;

  const byProduct = new Map<number, Listing[]>();
  for (const listing of item.otherPackSizeListings ?? []) {
    const size = listing.packSize;
    if (listing.productId === null || !size || size.unit !== current.unit || size.amount <= current.amount) continue;
    byProduct.set(listing.productId, [...(byProduct.get(listing.productId) ?? []), listing]);
  }

  const candidates = [...byProduct].flatMap(([productId, listings]): Suggestion[] => {
    const id = upsizeSuggestionId(productId);
    const option = rejected.has(id) ? undefined : atProduct(listings);
    const size = option?.listing.packSize;
    if (!option || !size) return [];
    const perUnit = option.effectivePriceCents / size.amount;
    const savingsCents = Math.round(currentPerUnit * size.amount - option.effectivePriceCents);
    if (!worthSuggesting(currentPerUnit, perUnit, savingsCents)) return [];
    return [{ id, kind: 'upsize', option, quantity: item.quantity, savingsCents }];
  });
  return candidates.sort(byMostSaved)[0];
}

export function multibuySuggestionId(quantity: number): string {
  return `multibuy-${quantity}`;
}

/** The quantity a multi-buy suggestion's id asks for, or undefined for another kind. */
export function multibuyQuantity(suggestionId: string): number | undefined {
  const match = /^multibuy-(\d+)$/.exec(suggestionId);
  return match ? Number(match[1]) : undefined;
}

/**
 * The larger quantity a multi-buy Offer needs (1+1 gratis when one is needed), when the Unit
 * price is then at least 15% lower and it saves at least €0.50 over buying that many at today's
 * price each. When several quantities qualify, the one saving most. Like an Upsize suggestion,
 * not for a fallback; a Store brand item counts, as this compares it with nothing but itself.
 */
function multibuySuggestion(
  item: EngineItem,
  assigned: Option,
  offers: ReadonlyMap<number, readonly Offer[]>,
  atQuantity: (quantity: number) => Option | undefined,
): Suggestion | undefined {
  if (assigned.product !== 'chosen') return undefined;
  const rejected = item.rejectedSuggestions ?? new Set<string>();
  const currentEach = assigned.effectivePriceCents / item.quantity;
  /** For each Offer on the Product, the next quantity above the Item's that completes its group. */
  const quantities = new Set(
    item.productListings.flatMap((listing) =>
      (offers.get(listing.id) ?? []).flatMap(({ mechanism }) => {
        const size = groupSize(mechanism);
        return size === undefined ? [] : [(Math.floor(item.quantity / size) + 1) * size];
      }),
    ),
  );

  const candidates = [...quantities].flatMap((quantity): Suggestion[] => {
    const id = multibuySuggestionId(quantity);
    const option = rejected.has(id) ? undefined : atQuantity(quantity);
    if (!option || option.product !== 'chosen' || !option.offer || groupSize(option.offer.mechanism) === undefined) {
      return [];
    }
    const savingsCents = Math.round(currentEach * quantity - option.effectivePriceCents);
    if (!worthSuggesting(currentEach, option.effectivePriceCents / quantity, savingsCents)) return [];
    return [{ id, kind: 'multibuy', option, quantity, savingsCents }];
  });
  return candidates.sort(byMostSaved)[0];
}

/** How many items a multi-buy Offer works on together; undefined for a straight price. */
function groupSize(mechanism: OfferMechanism): number | undefined {
  switch (mechanism.kind) {
    case 'straight_price':
      return undefined;
    case 'n_plus_m_free':
      return mechanism.buy + mechanism.free;
    case 'nth_item_percent_off':
      return mechanism.nth;
    case 'n_for_price':
      return mechanism.count;
  }
}

/** The thresholds every suggestion must meet, on Effective prices. */
function worthSuggesting(currentPerUnit: number, perUnit: number, savingsCents: number): boolean {
  return perUnit <= currentPerUnit * (1 - SUGGESTION_MIN_UNIT_PRICE_DROP) && savingsCents >= SUGGESTION_MIN_SAVINGS_CENTS;
}

function byMostSaved(a: Suggestion, b: Suggestion): number {
  return b.savingsCents - a.savingsCents || byStoreThenId(a.option.listing, b.option.listing);
}

function byStoreThenId(a: Listing, b: Listing): number {
  return STORE_CODES.indexOf(a.store.code) - STORE_CODES.indexOf(b.store.code) || a.id - b.id;
}
