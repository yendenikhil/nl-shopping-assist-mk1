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
import { isStoreBrand } from '../catalogue/store-brand.ts';
import type { ListingFeatures, MatchableListing, MatchDifference, Matcher, MatchVerdict } from './matcher.ts';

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
  if (isStoreBrand(listing.store, listing.name)) return null;
  const lower = listing.name.toLowerCase().trim();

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

    const similarity = wordSimilarity(a.words, b.words);
    const samePackSize = a.packSize !== null && b.packSize !== null &&
      a.packSize.unit === b.packSize.unit && a.packSize.amount === b.packSize.amount;
    const score =
      WEIGHTS.brand * (a.brand === b.brand ? 1 : 0) +
      WEIGHTS.name * similarity.dice +
      WEIGHTS.packSize * (samePackSize ? 1 : 0);

    const differences: MatchDifference[] = [];
    if (!samePackSize) {
      differences.push({ kind: 'packSize', listing: a.packSize?.text ?? null, candidate: b.packSize?.text ?? null });
    }
    if (a.attributes.join(' ') !== b.attributes.join(' ')) {
      differences.push({ kind: 'attributes', listing: a.attributes, candidate: b.attributes });
    }
    // A name word the other name has no counterpart for is a flavour or variant until a person says otherwise.
    if (similarity.unpairedA.length > 0 || similarity.unpairedB.length > 0) {
      differences.push({ kind: 'words', listing: similarity.unpairedA, candidate: similarity.unpairedB });
    }
    if (eanDiffers) differences.push({ kind: 'ean' });
    return { score: Math.round(score * 1000) / 1000, differences };
  },
};

/**
 * Order-free Dice similarity of two word lists, where each word pairs with its most alike unused
 * word, plus the words that found no partner on each side. Only a name's last word may be a
 * truncated form of the other's (Lidl cuts names short). Unpaired words cost score (both sides
 * having some usually means another flavour or variant: `latte caramel` / `latte macchiato`),
 * and any of them, even on one side only, stops an auto-link (the `words` difference): a long
 * Jumbo name and a short AH name may be the same good, but a person decides (ADR-0002).
 */
function wordSimilarity(a: readonly string[], b: readonly string[]) {
  if (a.length === 0 && b.length === 0) return { dice: 1, unpairedA: [], unpairedB: [] };
  const unused = b.map((word, index) => ({ word, last: index === b.length - 1 }));
  const unpairedA: string[] = [];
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
    } else {
      unpairedA.push(word);
    }
  }
  const dice = (2 * total) / (a.length + b.length);
  return {
    dice: pairs < a.length && pairs < b.length ? dice * SUBSTITUTION_PENALTY : dice,
    unpairedA,
    unpairedB: unused.map((u) => u.word),
  };
}

/** 1 for the same word; less for a truncated last word (`langlekker` / `langl`) or a one-letter typo. */
function wordAlike(a: { word: string; last: boolean }, b: { word: string; last: boolean }): number {
  if (a.word === b.word) return 1;
  const [short, long] = a.word.length <= b.word.length ? [a, b] : [b, a];
  if (short.last && short.word.length >= 4 && long.word.startsWith(short.word)) return 0.9;
  if (short.word.length >= 5 && editDistance(a.word, b.word) === 1) return 0.8;
  return 0;
}
