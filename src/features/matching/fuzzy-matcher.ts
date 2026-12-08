/**
 * The mk1 Matcher (ADR-0004): fuzzy text matching on normalised brand, name and Pack size.
 *
 * A name is read as: brand (first word) + attributes (bio, gezouten, halfvol, 1.5%, light, …) +
 * the remaining name words. Sizes in the name (`250g`, `250 gram`, `6 x 330 ml`) and filler words
 * (`pak`, `fles`) are dropped, Lidl-style abbreviations (`halfv.`) are expanded, and accents, case
 * and punctuation are ignored. Name words are compared order-free, tolerating a typo or a
 * truncated word.
 */
import { editDistance } from '../catalogue/search.ts';
import { normaliseForSearch } from '../catalogue/search-text.ts';
import { listingPackSize, type PackSize } from '../catalogue/pack-size.ts';
import type { ListingFeatures, MatchableListing, MatchDifference, Matcher, MatchVerdict } from './matcher.ts';

/** Store brands, as name prefixes (normalised). Their Listings are Store brand items: never matched. */
const STORE_BRANDS = [
  'ah', 'jumbo', 'dirk', '1 de beste', 'lidl', 'vomar',
  // Lidl own labels
  'milbona', 'pilos', 'combino', 'freeway', 'solevita', 'cien', 'w5', 'favorina', 'crivit', 'silvercrest',
  'deluxe', 'fairglobe', 'chef select', 'dulano', 'vitasia', 'snack day', 'tower gate', 'sondey', 'mcennedy',
  'alesto', 'envia', 'linessa', 'baresa', 'italiamo', 'trattoria alfredo', 'perlenbacher', 'kania', 'formil',
];
/** Dirk's `Bio+` normalises to `bio`, so it is recognised before normalising. */
const RAW_STORE_BRAND_PREFIXES = ['bio+'];

/** Name words that state an attribute, to the attribute. */
const ATTRIBUTE_WORDS = new Map<string, string>([
  ['bio', 'bio'], ['biologisch', 'bio'], ['biologische', 'bio'], ['organic', 'bio'], ['eko', 'bio'],
  ['gezouten', 'gezouten'], ['ongezouten', 'ongezouten'], ['zoutloos', 'ongezouten'],
  ['salted', 'gezouten'], ['unsalted', 'ongezouten'],
  ['vol', 'vol'], ['volle', 'vol'], ['halfvol', 'halfvol'], ['halfvolle', 'halfvol'],
  ['mager', 'mager'], ['magere', 'mager'],
  ['light', 'light'], ['lite', 'light'], ['zero', 'zero'], ['suikervrij', 'suikervrij'],
  ['lactosevrij', 'lactosevrij'], ['glutenvrij', 'glutenvrij'], ['cafeinevrij', 'cafeinevrij'], ['decafe', 'cafeinevrij'],
  ['koolzuurhoudend', 'bruisend'], ['bruisend', 'bruisend'], ['sparkling', 'bruisend'],
  ['koolzuurvrij', 'plat'], ['plat', 'plat'], ['still', 'plat'],
]);

/** Two-word phrases that state an attribute, checked before single words. */
const ATTRIBUTE_PHRASES = new Map<string, string>([
  ['licht gezouten', 'licht gezouten'], ['zonder zout', 'ongezouten'],
  ['zero sugar', 'zero'], ['zonder suiker', 'suikervrij'], ['no sugar', 'suikervrij'],
  ['minder zout', 'minder zout'], ['minder suiker', 'minder suiker'], ['minder suikers', 'minder suiker'],
  ['zonder koolzuur', 'plat'], ['met koolzuur', 'bruisend'],
  ['no fluoride', 'zonder fluoride'], ['zonder fluoride', 'zonder fluoride'],
]);

/** Receipt-style abbreviations (mostly Lidl) to the full word. */
const ABBREVIATIONS = new Map<string, string>([
  ['halfv', 'halfvolle'], ['ongez', 'ongezouten'], ['gez', 'gezouten'], ['biol', 'biologisch'], ['mayo', 'mayonaise'],
]);

/** Words that say nothing about which good it is. */
const FILLER_WORDS = new Set(['de', 'het', 'een', 'en', 'met', 'van', 'in', 'op', 'voor', 'per', 'x', 'pak', 'fles', 'blik', 'doos', 'stuk', 'stuks', 'tray', 'krat', 'wikkel', 'pack']);

const SIZE_IN_NAME =
  /(?<![\p{L}\p{N}])(?:\d+\s*[x×*]\s*)*\d+(?:[.,]\d+)?\s*(?:g|gr|grm|gram|grams|kg|kilo|ml|cl|l|lt|ltr|liter|liters|litre|st|stk|stuk|stuks)\.?(?![\p{L}\p{N}])/giu;
const PERCENTAGE = /(?<![\p{N}.,])(\d+(?:[.,]\d+)?)\s*%/gu;

const WEIGHTS = { brand: 0.25, name: 0.5, packSize: 0.25 };
const SUBSTITUTION_PENALTY = 0.8;

interface ReadName extends ListingFeatures {
  /** Name words other than brand and attributes. */
  words: string[];
  packSize: PackSize | null;
}

const cache = new WeakMap<MatchableListing, ReadName | null>();

function readName(listing: MatchableListing): ReadName | null {
  if (cache.has(listing)) return cache.get(listing) ?? null;
  const result = readNameUncached(listing);
  cache.set(listing, result);
  return result;
}

function readNameUncached(listing: MatchableListing): ReadName | null {
  const lower = listing.name.toLowerCase().trim();
  if (RAW_STORE_BRAND_PREFIXES.some((prefix) => lower.startsWith(prefix))) return null;
  const normalisedName = normaliseForSearch(lower);
  if (STORE_BRANDS.some((brand) => normalisedName === brand || normalisedName.startsWith(`${brand} `))) return null;

  const attributes = new Set<string>();
  const withoutPercentages = lower.replace(PERCENTAGE, (_, n: string) => {
    attributes.add(`${n.replace(',', '.')}%`);
    return ' ';
  });
  const tokens = normaliseForSearch(withoutPercentages.replace(SIZE_IN_NAME, ' '))
    .split(' ')
    .filter(Boolean)
    .map((token) => ABBREVIATIONS.get(token) ?? token);
  const [brand, ...rest] = tokens;
  if (!brand) return null;

  const words: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    const phrase = ATTRIBUTE_PHRASES.get(`${token} ${rest[i + 1]}`);
    if (phrase) {
      attributes.add(phrase);
      i++;
    } else if (ATTRIBUTE_WORDS.has(token)) {
      attributes.add(ATTRIBUTE_WORDS.get(token)!);
    } else if (!FILLER_WORDS.has(token)) {
      words.push(token);
    }
  }
  const sortedAttributes = [...attributes].sort();
  return {
    brand,
    attributes: sortedAttributes,
    goodKey: [brand, [...words].sort().join(' '), sortedAttributes.join(' ')].join('|'),
    words,
    packSize: listingPackSize(listing.name, listing.sizeText),
  };
}

export const fuzzyMatcher: Matcher = {
  read(listing) {
    const read = readName(listing);
    return read && { brand: read.brand, attributes: read.attributes, goodKey: read.goodKey };
  },

  compare(listing, candidate): MatchVerdict {
    const eanDiffers = listing.ean !== null && candidate.ean !== null && listing.ean !== candidate.ean;
    if (listing.ean !== null && listing.ean === candidate.ean) return { score: 1, differences: [] };

    const a = readName(listing);
    const b = readName(candidate);
    if (!a || !b) return { score: 0, differences: [] };

    const samePackSize = a.packSize !== null && b.packSize !== null &&
      a.packSize.unit === b.packSize.unit && a.packSize.amount === b.packSize.amount;
    const score =
      WEIGHTS.brand * (a.brand === b.brand ? 1 : 0) +
      WEIGHTS.name * wordSimilarity(a.words, b.words) +
      WEIGHTS.packSize * (samePackSize ? 1 : 0);

    const differences: MatchDifference[] = [];
    if (!samePackSize) {
      differences.push({ kind: 'packSize', listing: a.packSize?.text ?? null, candidate: b.packSize?.text ?? null });
    }
    if (a.attributes.join(' ') !== b.attributes.join(' ')) {
      differences.push({ kind: 'attributes', listing: a.attributes, candidate: b.attributes });
    }
    if (eanDiffers) differences.push({ kind: 'ean' });
    return { score: Math.round(score * 1000) / 1000, differences };
  },
};

/**
 * Order-free Dice similarity of two word lists, where each word pairs with its most alike unused
 * word. Only a name's last word may be a truncated form of the other's (Lidl cuts names short).
 * One name having extra words is common (Jumbo's long names); both having words the other lacks
 * usually means another flavour or variant (`latte caramel` / `latte macchiato`), so it costs more.
 */
function wordSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const unused = b.map((word, index) => ({ word, last: index === b.length - 1 }));
  let total = 0;
  let pairs = 0;
  for (const [i, word] of a.entries()) {
    let bestIndex = -1;
    let best = 0;
    unused.forEach((other, index) => {
      const similarity = wordAlike({ word, last: i === a.length - 1 }, other);
      if (similarity > best) [best, bestIndex] = [similarity, index];
    });
    if (bestIndex >= 0) {
      total += best;
      pairs++;
      unused.splice(bestIndex, 1);
    }
  }
  const dice = (2 * total) / (a.length + b.length);
  return pairs < a.length && pairs < b.length ? dice * SUBSTITUTION_PENALTY : dice;
}

/** 1 for the same word; less for a truncated last word (`langlekker` / `langl`) or a one-letter typo. */
function wordAlike(a: { word: string; last: boolean }, b: { word: string; last: boolean }): number {
  if (a.word === b.word) return 1;
  const [short, long] = a.word.length <= b.word.length ? [a, b] : [b, a];
  if (short.last && short.word.length >= 4 && long.word.startsWith(short.word)) return 0.9;
  if (short.word.length >= 5 && editDistance(a.word, b.word) === 1) return 0.8;
  return 0;
}
