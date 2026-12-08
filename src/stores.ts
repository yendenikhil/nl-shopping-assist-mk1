/** The Stores in scope (GLOSSARY: Store). Codes match the Checkjebon store codes and the `stores` table. */
export const STORE_CODES = ['ah', 'jumbo', 'lidl', 'dirk', 'vomar'] as const;

export type StoreCode = (typeof STORE_CODES)[number];

export function isStoreCode(value: string): value is StoreCode {
  return (STORE_CODES as readonly string[]).includes(value);
}
