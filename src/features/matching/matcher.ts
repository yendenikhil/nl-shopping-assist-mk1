/**
 * THE Matcher interface (ADR-0004): decides how alike two Listings are. mk1 uses fuzzy text
 * matching (fuzzy-matcher.ts); an LLM-backed Matcher can replace it by implementing this.
 * The auto-link rule of ADR-0002 is not the Matcher's business: it lives in `isAutoLink`, so any
 * Matcher is held to it.
 */
import type { StoreCode } from '../../stores.ts';

/** What a Matcher sees of a Listing. */
export interface MatchableListing {
  store: StoreCode;
  name: string;
  /** The size string as the source gives it; may be empty. */
  sizeText: string;
  ean: string | null;
}

/** What the Matcher reads from a Listing's name. */
export interface ListingFeatures {
  /** Normalised brand, e.g. `campina`. Only Listings with the same brand are compared. */
  brand: string;
  /** Normalised attributes, sorted: `bio`, `gezouten`, `ongezouten`, `halfvol`, `1.5%`, `light`, … */
  attributes: string[];
  /** Brand, name words and attributes without the Pack size: equal for the same good in another Pack size. */
  goodKey: string;
}

/** Why two Listings are not certainly the same Product. */
export type MatchDifference =
  /** Pack sizes differ, or one is unknown. Texts are the parsed Pack sizes, null when unknown. */
  | { kind: 'packSize'; listing: string | null; candidate: string | null }
  /** Attributes differ (bio vs not, gezouten vs ongezouten, …). */
  | { kind: 'attributes'; listing: string[]; candidate: string[] }
  /** Name words one side has no counterpart for on the other: probably a flavour or variant. */
  | { kind: 'words'; listing: string[]; candidate: string[] }
  /** Both have an EAN and they differ. */
  | { kind: 'ean' };

export interface MatchVerdict {
  /** 0..1: how alike brand, name and Pack size are. */
  score: number;
  differences: MatchDifference[];
}

export interface Matcher {
  /** The Listing's features, or null when it is a Store brand item, which is never matched. */
  read(listing: MatchableListing): ListingFeatures | null;
  /** Scores `listing` against `candidate`, a Listing at another Store. */
  compare(listing: MatchableListing, candidate: MatchableListing): MatchVerdict;
}

/** Score from which a Match with no differences is linked without asking (ADR-0002). */
export const AUTO_LINK_THRESHOLD = 0.9;
/** Score from which a Match that can't be linked automatically is queued for review (#15). */
export const REVIEW_THRESHOLD = 0.6;

/** ADR-0002: link automatically only above the threshold and with identical Pack size and attributes. */
export function isAutoLink(verdict: MatchVerdict): boolean {
  return verdict.score >= AUTO_LINK_THRESHOLD && verdict.differences.length === 0;
}
