/**
 * Suggestions: the comparison engine's third stage. After each Item has its assigned option, a
 * suggestion proposes buying it another way that saves money (GLOSSARY: Upsize suggestion; #23
 * adds multi-buy Offer suggestions as another `kind`).
 *
 * Every suggestion has a stable `id` (`<kind>-<subject>`, e.g. `upsize-42` for Product 42). The
 * shopper accepts it for this Trip only (stored on the Trip, applied when the Trip's Items are
 * loaded) or rejects it, which is remembered on the Item: an id in `EngineItem.rejectedSuggestions`
 * is never suggested again. Pure, like the rest of the engine.
 */
import type { Listing } from '../catalogue/listings.ts';
import { STORE_CODES } from '../../stores.ts';
import type { EngineItem, Option } from './comparison-engine.ts';
import { effectivePriceCents } from './effective-price.ts';

export type SuggestionKind = 'upsize';

export interface Suggestion {
  /** Stable across Validations, so a rejection can be remembered: `upsize-<productId>`. */
  id: string;
  kind: SuggestionKind;
  /** The option the Item would take instead. */
  option: Option;
  /** What the shopper saves by taking it, in cents. */
  savingsCents: number;
}

/** An Upsize suggestion needs a Unit price at least this much lower ... */
export const UPSIZE_MIN_UNIT_PRICE_DROP = 0.15;
/** ... and must save at least this many cents. */
export const UPSIZE_MIN_SAVINGS_CENTS = 50;

/** Every suggestion for an Item assigned to `assigned`, minus the ones the shopper rejected. */
export function suggestionsFor(item: EngineItem, assigned: Option): Suggestion[] {
  const rejected = item.rejectedSuggestions ?? new Set<string>();
  return [upsizeSuggestion(item, assigned)].filter(
    (suggestion): suggestion is Suggestion => suggestion !== undefined && !rejected.has(suggestion.id),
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
 */
function upsizeSuggestion(item: EngineItem, assigned: Option): Suggestion | undefined {
  const current = assigned.listing.packSize;
  if (item.kind !== 'product' || assigned.product !== 'chosen' || !current) return undefined;
  const rejected = item.rejectedSuggestions ?? new Set<string>();
  /** Effective price per base unit (g, ml, piece) of the assigned option. */
  const currentPerUnit = assigned.effectivePriceCents / current.amount;

  const candidates = (item.otherPackSizeListings ?? []).flatMap((listing): Suggestion[] => {
    const size = listing.packSize;
    if (listing.productId === null || !size || size.unit !== current.unit || size.amount <= current.amount) return [];
    const id = upsizeSuggestionId(listing.productId);
    if (rejected.has(id)) return [];
    const effective = effectivePriceCents(listing, item.quantity);
    const perUnit = effective / size.amount;
    const savingsCents = Math.round(currentPerUnit * size.amount - effective);
    if (perUnit > currentPerUnit * (1 - UPSIZE_MIN_UNIT_PRICE_DROP)) return [];
    if (savingsCents < UPSIZE_MIN_SAVINGS_CENTS) return [];
    return [{ id, kind: 'upsize', option: { listing, product: 'chosen', offer: null, effectivePriceCents: effective }, savingsCents }];
  });
  return candidates.sort(byMostSaved)[0];
}

function byMostSaved(a: Suggestion, b: Suggestion): number {
  return b.savingsCents - a.savingsCents || byStoreThenId(a.option.listing, b.option.listing);
}

function byStoreThenId(a: Listing, b: Listing): number {
  return STORE_CODES.indexOf(a.store.code) - STORE_CODES.indexOf(b.store.code) || a.id - b.id;
}
