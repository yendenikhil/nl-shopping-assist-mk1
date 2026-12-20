/**
 * Reading a Store's answer so that a block is told apart from a network error (price-source.ts):
 * the Catalogue refresh is retried after the one and not after the other.
 */
import { StoreBlockedError, StoreNetworkError } from './price-source.ts';

/**
 * What block and challenge pages say of themselves: AH's own, Akamai's, Cloudflare's, DataDome's,
 * Imperva's, PerimeterX's, and captchas. A proxy's own "502 Bad Gateway" page says none of it.
 */
const CHALLENGE_PAGE = /verzoek is geblokkeerd|toegang geblokkeerd|access denied|just a moment|cf-challenge|cf_chl_|captcha|datadome|incapsula|pardon our interruption/i;

/**
 * The error for an answer whose HTTP status is not a success: a block, a network error, or
 * neither. A block or challenge page is a block whatever status it is served with.
 */
export async function statusError(res: Response, message: string): Promise<Error> {
  const body = await res.text();
  const challenge = res.headers.get('cf-mitigated') === 'challenge' || (body.trimStart().startsWith('<') && CHALLENGE_PAGE.test(body));
  if (challenge || res.status === 403 || res.status === 429) return new StoreBlockedError(message);
  return res.status >= 500 ? new StoreNetworkError(message) : new Error(message);
}

/** The body as JSON; anything else where JSON was due is a block or challenge page. */
export function parseStoreJson(body: string, store: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new StoreBlockedError(`${store}: the answer was not JSON (a block or challenge page?)`);
  }
}
