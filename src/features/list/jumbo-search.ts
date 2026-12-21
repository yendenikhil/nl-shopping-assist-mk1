/**
 * The live Jumbo search behind autocomplete (#82). Jumbo's range may not be crawled (ADR-0006), so
 * a Jumbo product the catalogue lacks comes in here, when the shopper searches for it. What Jumbo
 * answers is kept as Listings, fetched live, and matched to Products.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import { currentHousehold, currentMember } from '../households/households.ts';
import { type Connector, type SourceListing, StoreBlockedError } from '../../price-sources/price-source.ts';
import { findListingById } from '../catalogue/listings.ts';
import { keepStoreAnswer } from '../catalogue/store-answer.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { isBlocked, recordBlock } from '../connector-status/store-blocks.ts';
import { autocomplete, type Candidate, candidatesBeyond } from './autocomplete.ts';

/** Shorter search text than this is not worth asking Jumbo about. */
const MIN_QUERY_LENGTH = 3;
/** How long one answer serves the same search text, so that it is not asked again. */
const REPEAT_AFTER_MS = 10 * 60 * 1000;

/** Each sign-in may have Jumbo asked this seldom, on top of the cache (ADR-0013). */
const MIN_BETWEEN_ASKS_MS = 2_000;


/** The Member has had Jumbo asked less than 2 s ago. */
export class SearchingTooOftenError extends Error {
  static readonly RETRY_AFTER_MS = MIN_BETWEEN_ASKS_MS;
  constructor() {
    super('Searching Jumbo too often. Try again in a moment.');
  }
}

interface Asked {
  at: number;
  /** The ids of the Listings Jumbo answered with; pending while it is asked. */
  ids: Promise<number[]>;
}

/**
 * The live search of one app, which remembers what it was asked: what Jumbo's answer to `query`
 * adds to the local Candidates.
 */
export function jumboSearch(deps: AppDeps): (query: string) => Promise<Candidate[]> {
  const { db, clock, priceSources } = deps;
  const recent = new Map<string, Asked>();
  /** When Jumbo was last asked for each Member, in clock milliseconds. */
  const lastAskedFor = new Map<number, number>();

  /** Asks Jumbo and stores the answer. A failing Jumbo answers nothing: the local Candidates stand. */
  const request = (connector: Connector, text: string): Promise<number[]> =>
    connector.search(text).then(
      (found) => {
        markConnectorWorking(db, connector.store);
        return keep(db, found, clock.now());
      },
      (error: Error) => {
        markConnectorBroken(db, connector.store, error.message, clock.now());
        // Blocked, Jumbo is asked nothing until its health check succeeds (store-blocks.ts).
        if (error instanceof StoreBlockedError) recordBlock(db, connector.store, clock.now());
        return [];
      },
    );

  const ask = (connector: Connector, text: string): Promise<number[]> => {
    const now = clock.now().getTime();
    for (const [key, asked] of recent) if (now - asked.at >= REPEAT_AFTER_MS) recent.delete(key);
    const known = recent.get(text);
    if (known) return known.ids;
    const member = currentMember();
    const before = lastAskedFor.get(member);
    if (before !== undefined && now - before < MIN_BETWEEN_ASKS_MS) throw new SearchingTooOftenError();
    lastAskedFor.set(member, now);
    const ids = request(connector, text);
    recent.set(text, { at: now, ids });
    return ids;
  };

  return async (query) => {
    const connector = priceSources.connectors.find((c) => c.store === 'jumbo');
    const text = query.trim().toLowerCase().replace(/\s+/g, ' ');
    const household = currentHousehold();
    // Jumbo is asked only while this Household uses it (ADR-0014), and while it has not refused us.
    if (!connector || text.length < MIN_QUERY_LENGTH || isBlocked(db, connector.store) || !storesInUse(db, household).includes('jumbo')) return [];
    // What the page already shows: read before Jumbo's answer is stored.
    const shown = autocomplete(db, household, query);
    const ids = await ask(connector, text);
    return candidatesBeyond(db, household, shown, ids.flatMap((id) => findListingById(db, id) ?? []));
  };
}

/** Stores Jumbo's answer; returns the Listings' ids, those new to the catalogue first. */
function keep(db: Database, listings: readonly SourceListing[], seenAt: Date): number[] {
  const { created, updated } = transaction(db, () => keepStoreAnswer(db, listings, seenAt, { live: true }));
  return [...created, ...updated];
}
