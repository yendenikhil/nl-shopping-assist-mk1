/**
 * The live Jumbo search behind autocomplete (#82). Jumbo's range may not be crawled (ADR-0006), so
 * a Jumbo product the catalogue lacks comes in here, when the shopper searches for it. What Jumbo
 * answers is kept as Listings, fetched live, and matched to Products.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import { currentHousehold } from '../households/households.ts';
import { type Connector, type SourceListing, StoreBlockedError } from '../../price-sources/price-source.ts';
import { findListingById } from '../catalogue/listings.ts';
import { keepStoreAnswer } from '../catalogue/store-answer.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { autocomplete, type Candidate, candidatesBeyond } from './autocomplete.ts';

/** Shorter search text than this is not worth asking Jumbo about. */
const MIN_QUERY_LENGTH = 3;
/** How long one answer serves the same search text, so that it is not asked again. */
const REPEAT_AFTER_MS = 10 * 60 * 1000;
/** How long nothing new is asked after Jumbo blocked us: each pause in typing must not be a retry. */
const PAUSE_AFTER_BLOCK_MS = 60 * 60 * 1000;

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
  const household = currentHousehold(deps);
  const recent = new Map<string, Asked>();
  let pausedUntil = 0;

  /** Asks Jumbo and stores the answer. A failing Jumbo answers nothing: the local Candidates stand. */
  const request = (connector: Connector, text: string): Promise<number[]> =>
    connector.search(text).then(
      (found) => {
        markConnectorWorking(db, connector.store);
        return keep(db, found, clock.now());
      },
      (error: Error) => {
        markConnectorBroken(db, connector.store, error.message, clock.now());
        if (error instanceof StoreBlockedError) pausedUntil = clock.now().getTime() + PAUSE_AFTER_BLOCK_MS;
        return [];
      },
    );

  const ask = (connector: Connector, text: string): Promise<number[]> => {
    const now = clock.now().getTime();
    for (const [key, asked] of recent) if (now - asked.at >= REPEAT_AFTER_MS) recent.delete(key);
    const known = recent.get(text);
    if (known) return known.ids;
    if (now < pausedUntil) return Promise.resolve([]);
    const ids = request(connector, text);
    recent.set(text, { at: now, ids });
    return ids;
  };

  return async (query) => {
    const connector = priceSources.connectors.find((c) => c.store === 'jumbo');
    const text = query.trim().toLowerCase().replace(/\s+/g, ' ');
    // Jumbo is asked only while this Household uses it (ADR-0014).
    if (!connector || text.length < MIN_QUERY_LENGTH || !storesInUse(db, household).includes('jumbo')) return [];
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
