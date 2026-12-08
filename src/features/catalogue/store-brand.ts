/**
 * Store brand detection (GLOSSARY: Store brand item). A Store's own-label Listing is never
 * compared or matched, so the List (#13) and the Matcher (#14) both ask this module.
 *
 * Checkjebon has no brand field: the brand starts the name. A Listing is a Store brand Listing
 * when its name starts with one of its own Store's labels, as a whole word or phrase
 * (`AH Biologisch …`, `Jumbo's roodmerk …`, `1 de Beste …`). Labels are per Store: `G'woon` at
 * Vomar is own label, but `AH …` sold at Jumbo would not be.
 *
 * Not detectable: own-label Listings with no brand in the name (most of Lidl:
 * `Verse halfvolle melk`, and unbranded fresh produce). The shopper can still put those on
 * the List as Store brand items explicitly.
 */
import type { StoreCode } from '../../stores.ts';

/** Name prefixes of each Store's own labels. Extend these as new labels turn up. */
export const STORE_BRAND_LABELS: Readonly<Record<StoreCode, readonly string[]>> = {
  ah: ['AH'],
  jumbo: ['Jumbo'],
  lidl: [
    'Lidl', 'Milbona', 'Pilos', 'Cien', 'W5', 'Solevita', 'Freeway', 'Combino', 'Crownfield',
    'Chef Select', 'Deluxe', 'Favorina', 'Snack Day', 'Vitasia', 'Italiamo', 'Eridanous',
    'Bellarom', 'Perlenbacher', 'Lupilu', 'Dulano', 'Golden Seafood', 'Nixe', 'Alesto',
    'Sondey', 'Tastino', 'Fin Carré', 'Baresa', 'Silvercrest', 'Parkside', 'Livarno', 'Crivit',
    'Esmara',
  ],
  dirk: ['Dirk', '1 de Beste', 'Bio+', "G'woon"],
  vomar: ['Vomar', "G'woon"],
};

/** True when the Listing named `name` at `store` is that Store's own label. */
export function isStoreBrand(store: StoreCode, name: string): boolean {
  const lowerName = name.trimStart().toLocaleLowerCase('nl');
  return STORE_BRAND_LABELS[store].some((label) => {
    const lowerLabel = label.toLocaleLowerCase('nl');
    return lowerName.startsWith(lowerLabel) && !/^[\p{L}\p{N}]/u.test(lowerName.slice(lowerLabel.length));
  });
}
