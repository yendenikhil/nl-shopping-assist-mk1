/**
 * Reading a Store's answer so that a block is told apart from a network error (price-source.ts):
 * the Catalogue refresh is retried after the one and not after the other.
 */
import { StoreBlockedError, StoreNetworkError } from './price-source.ts';

/** The error for an HTTP status that is not a success: a block, a network error, or neither. */
export function statusError(status: number, message: string): Error {
  if (status === 403 || status === 429) return new StoreBlockedError(message);
  return status >= 500 ? new StoreNetworkError(message) : new Error(message);
}

/** The body as JSON; anything else where JSON was due is a block or challenge page. */
export function parseStoreJson(body: string, store: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new StoreBlockedError(`${store}: the answer was not JSON (a block or challenge page?)`);
  }
}
