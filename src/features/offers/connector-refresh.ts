/**
 * Refreshing Listings from a Store's Connector: current prices and Offers for the given Listings,
 * asked for in batches of the Connector's declared size, in the order given. Each batch is
 * written in its own transaction as it arrives: every fetched price becomes the Listing's price
 * and its Price history point for the day; the batch's Offers are replaced by the running ones.
 * Used by the daily Offer fetch, and by a Price check (`checkPrices` in trips/price-check.ts).
 *
 * With a time budget, batches are asked for until it runs out (measured on the injected clock);
 * the ones written stay, the rest keep their last known prices. The outcome sets or clears the
 * Store's "Connector broken" status: answering some batches counts as working.
 */
import { transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { Connector, ListingRef } from '../../price-sources/price-source.ts';
import { failureKind, type FailureKind } from '../../price-sources/store-answers.ts';
import { keepStoreAnswer } from '../catalogue/store-answer.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { recordBlock } from '../connector-status/store-blocks.ts';
import { replaceOffers } from './offers.ts';

export interface RefreshResult {
  /** Listings the Store answered with, and Offers now stored for them. */
  listings: number;
  offers: number;
  /** Of the refs at this Store: how many were asked and written, and how many keep their last known prices. */
  checked: number;
  unchecked: number;
  /** Set when the Connector failed outright, and is now marked "Connector broken". */
  error?: string;
  /** What kind of failure `error` is. */
  kind?: FailureKind;
}

export interface RefreshOptions {
  /**
   * The Store's time budget in ms, given how many batches its refs make (a List's Price check
   * grows it with the List). Without it, only the Connector's own requests time out.
   */
  budgetMs?: (batches: number) => number;
}

/**
 * Never throws for the Connector: an error, a block, or not one batch answered within the budget
 * is an outright failure, reported in `error`. Batches written before an error stay written.
 */
export async function refreshFromConnector(
  { db, clock }: Pick<AppDeps, 'db' | 'clock'>,
  connector: Connector,
  refs: readonly ListingRef[],
  { budgetMs }: RefreshOptions = {},
): Promise<RefreshResult> {
  const ours = refs.filter((ref) => ref.store === connector.store);
  const result: RefreshResult = { listings: 0, offers: 0, checked: 0, unchecked: ours.length };
  // Nothing to ask, so nothing learnt about the Connector either.
  if (ours.length === 0) return result;

  const batches = batchesOf(ours, connector.batchSize);
  const limit = budgetMs === undefined ? undefined : timeLimit(budgetMs(batches.length), clock);
  try {
    for (const batch of batches) {
      const answer = await answerInTime(connector, batch, limit?.msLeft);
      // Out of time: the batches already written stay.
      if (!answer) break;
      const seenAt = clock.now();
      transaction(db, () => {
        keepStoreAnswer(db, answer.listings, seenAt, { live: true });
        result.listings += answer.listings.length;
        result.offers += replaceOffers(db, batch, answer.offers, seenAt);
      });
      result.checked += batch.length;
      result.unchecked -= batch.length;
    }
    // Without a time limit every batch answers or throws, so only a limit leaves nothing checked.
    if (limit && result.checked === 0) throw new Error(`No answer within ${limit.ms / 1000} s`);
    markConnectorWorking(db, connector.store);
  } catch (error) {
    result.error = (error as Error).message;
    result.kind = failureKind(error);
    if (result.kind === 'blocked') recordBlock(db, connector.store, clock.now());
    markConnectorBroken(db, connector.store, result.error, clock.now());
  }
  return result;
}

/** A time budget of `ms` from now, and how many ms of it are left, both on the injected clock. */
function timeLimit(ms: number, clock: AppDeps['clock']): { ms: number; msLeft: () => number } {
  const deadline = clock.now().getTime() + ms;
  return { ms, msLeft: () => deadline - clock.now().getTime() };
}

/**
 * The Connector's Listings and Offers for one batch, or undefined when the time left (`msLeft`, on
 * the clock) runs out first. A late answer is dropped: nothing is written once given up on.
 */
async function answerInTime(connector: Connector, batch: readonly ListingRef[], msLeft: (() => number) | undefined) {
  const fetched = async () => ({
    // Listings first: a Connector may answer fetchOffers from the same response (AH does).
    listings: await connector.fetchListings(batch),
    offers: await connector.fetchOffers(batch),
  });
  if (msLeft === undefined) return fetched();
  if (msLeft() <= 0) return undefined;
  const answer = await within(msLeft(), fetched());
  return answer && msLeft() >= 0 ? answer : undefined;
}

/** The refs in batches of `size`, in the order given. */
function batchesOf<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

/** The promise's result, or undefined when it takes longer than `ms`. */
async function within<T>(ms: number, promise: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
