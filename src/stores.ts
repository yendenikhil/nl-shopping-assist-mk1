/** The Stores in scope (GLOSSARY: Store). Codes match the Checkjebon store codes and the `stores` table. */
export const STORE_CODES = ['ah', 'jumbo', 'lidl', 'dirk', 'vomar'] as const;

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
  lidl: 'https://www.lidl.nl/c/store/aanbiedingen/a10008785',
  vomar: 'https://www.vomar.nl/acties',
};
