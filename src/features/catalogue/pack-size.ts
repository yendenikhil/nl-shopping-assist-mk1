/**
 * Pack size and Unit price (GLOSSARY). Parses a Store's size string into a total amount in a
 * base unit (g, ml or piece) and derives the Unit price per kg, per L or per piece.
 */

export type BaseUnit = 'g' | 'ml' | 'piece';

export interface PackSize {
  /** Total amount in the base unit, multipacks multiplied out: `6 x 1,5 l` → 9000 ml. */
  amount: number;
  unit: BaseUnit;
  /** The size text this was read from. */
  text: string;
}

export interface UnitPrice {
  cents: number;
  per: 'kg' | 'l' | 'piece';
}

/** Every unit spelling seen in the Baseline catalogue, lower-cased, to its base unit. */
const UNITS = new Map<string, { unit: BaseUnit; factor: number }>();
function spellings(names: string[], unit: BaseUnit, factor: number): void {
  for (const name of names) UNITS.set(name, { unit, factor });
}
spellings(['g', 'gr', 'grm', 'gram', 'grams', 'gramm'], 'g', 1);
spellings(['kg', 'kilo', 'kilos', 'kilogram', 'kgrams'], 'g', 1000);
spellings(['ml', 'mililiter', 'mililiters', 'milliliter', 'milliliters'], 'ml', 1);
spellings(['cl', 'centiliter'], 'ml', 10);
spellings(['l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres'], 'ml', 1000);
spellings(['st', 'stk', 'stuk', 'stuks', 'piece', 'pieces'], 'piece', 1);

/** A number with a Dutch decimal comma or a decimal point: `1,5`, `1.5`, `330`. */
const NUMBER = String.raw`\d+(?:[.,]\d+)?`;
/**
 * Optional multipack counts (`6 x`, `4 x 6 x`, `3x`, `6 ×`), then one amount and its unit,
 * then an optional trailing dot. `6 x 1,5 l` → counts `6 x `, amount `1,5`, unit `l`.
 */
const PACK = new RegExp(String.raw`^((?:\d+\s*[x×*]\s*)*)(${NUMBER})\s*([a-z]+)\.?$`, 'i');
/** Packaging notes after the size: `6 x 1 L • Zonder doos`, `12 x 10 st - met doos`. */
const PACKAGING_NOTE = /\s*(?:•|\s-\s).*$/;

export function parsePackSize(sizeText: string): PackSize | null {
  const text = sizeText.trim().replace(/\s+/g, ' ');
  const match = PACK.exec(text.replace(PACKAGING_NOTE, ''));
  if (!match) return null;
  const unit = UNITS.get(match[3]!.toLowerCase());
  if (!unit) return null;
  const count = (match[1]!.match(/\d+/g) ?? []).reduce((product, n) => product * Number(n), 1);
  const amount = round(count * parseNumber(match[2]!) * unit.factor);
  if (amount <= 0) return null;
  return { amount, unit: unit.unit, text };
}

/** A size at the very end of a name: `… Roomboter 250 g`, `… 3x 8x250 ml`, `… krat 24x30cl.` */
const SIZE_AT_END_OF_NAME = new RegExp(String.raw`(?:^|\s)((?:\d+\s*[x×*]\s*)*${NUMBER}\s*[a-z]+\.?)$`, 'i');

/**
 * A Listing's Pack size from its size string, or from the end of its name when the size string
 * is empty (Jumbo often puts the size only in the name). When both give a size of the same kind
 * but disagree (Jumbo's `8 x 1.5 liter` case named `… 1,5 L`), the Pack size is unknown rather
 * than guessed.
 */
export function listingPackSize(name: string, sizeText: string): PackSize | null {
  const nameSize = SIZE_AT_END_OF_NAME.exec(name.trim())?.[1];
  const fromName = nameSize ? parsePackSize(nameSize) : null;
  if (!sizeText.trim()) return fromName;

  const fromSizeText = parsePackSize(sizeText);
  if (fromSizeText && fromName && fromName.unit === fromSizeText.unit && fromName.amount !== fromSizeText.amount) {
    return null;
  }
  return fromSizeText;
}

function parseNumber(text: string): number {
  return Number(text.replace(',', '.'));
}

/** Removes floating-point noise: 0.33 * 1000 → 330, not 330.00000000000006. */
function round(amount: number): number {
  return Math.round(amount * 1000) / 1000;
}

const PER: Record<BaseUnit, { per: UnitPrice['per']; baseAmount: number }> = {
  g: { per: 'kg', baseAmount: 1000 },
  ml: { per: 'l', baseAmount: 1000 },
  piece: { per: 'piece', baseAmount: 1 },
};

export function unitPrice(priceCents: number, packSize: PackSize): UnitPrice {
  const { per, baseAmount } = PER[packSize.unit];
  return { cents: Math.round((priceCents * baseAmount) / packSize.amount), per };
}
