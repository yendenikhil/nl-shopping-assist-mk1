/** The Stores in scope (GLOSSARY: Store). Codes match the Checkjebon store codes and the `stores` table. */
export const STORE_CODES = ['ah', 'jumbo', 'dirk', 'vomar'] as const;

/**
 * The order Stores are shown in, Lidl's old place included: it is no longer a Store, but its row
 * stays in the `stores` table and a past Trip can still name it.
 */
const DISPLAY_ORDER: readonly string[] = ['ah', 'jumbo', 'lidl', 'dirk', 'vomar'];

/** Sorts Stores into the order they are shown in. */
export function byStoreOrder(a: StoreRef, b: StoreRef): number {
  return DISPLAY_ORDER.indexOf(a.code) - DISPLAY_ORDER.indexOf(b.code);
}

export type StoreCode = (typeof STORE_CODES)[number];

/** A Store as the API names it: its code and its display name. */
export interface StoreRef {
  code: StoreCode;
  name: string;
}

export function isStoreCode(value: string): value is StoreCode {
  return (STORE_CODES as readonly string[]).includes(value);
}

/**
 * Where each Store shows its Offers (final URLs, no redirect): the link for a group Offer, which has none of its own.
 * The Stores table holds no Store URL, so this is the one place.
 */
export const STORE_OFFERS_PAGE: Record<StoreCode, string> = {
  ah: 'https://www.ah.nl/bonus',
  jumbo: 'https://www.jumbo.com/aanbiedingen/nu',
  dirk: 'https://www.dirk.nl/aanbiedingen',
  vomar: 'https://www.vomar.nl/acties',
};
