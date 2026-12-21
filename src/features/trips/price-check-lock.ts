/**
 * One Price check runs at a time per Household (ADR-0013): the Installation's daily ceiling per
 * Store (ADR-0010) is shared between Households, so one cannot ask for more than one check's worth
 * at once. Held in memory: only the server runs Price checks for a request, and a restart ends them all.
 */
import { currentHousehold } from '../households/households.ts';

export class PriceCheckRunningError extends Error {
  constructor() {
    super('A Price check is already running. Try again when it is done.');
  }
}

const running = new Set<number>();

/** Runs `check` unless this Household's Price check is already running, which throws PriceCheckRunningError. */
export async function onePriceCheckAtATime<T>(check: () => Promise<T>): Promise<T> {
  const household = currentHousehold();
  if (running.has(household)) throw new PriceCheckRunningError();
  running.add(household);
  try {
    return await check();
  } finally {
    running.delete(household);
  }
}
