/**
 * The ntfy push after the daily Offer fetch: Watched Products on Offer, published to the Household's topic in
 * its settings (`POST <server>/<topic>`, the message as the body; the server is the Installation's, ADR-0013). Only Offers not pushed before
 * go out, so a re-run, or the next day of the same Offer, is silent. A failed push is reported, not
 * thrown, and records nothing, so a later run sends those Offers if they are still running.
 */
import type { AppDeps } from '../../deps.ts';
import { getSettings } from '../settings/settings.ts';
import { recordPushed, wasPushed } from './pushed-offers.ts';
import type { WatchedOffer, WatchedProduct } from './watches.ts';

/** What became of the push. */
export type PushResult =
  | { status: 'sent'; products: number }
  | { status: 'disabled' }
  | { status: 'nothing_new' }
  | { status: 'failed'; error: string };

const PUSH_TIMEOUT_MS = 10_000;
/** ntfy turns a message over 4096 bytes into a file attachment; this leaves room for "and N more". */
const MAX_MESSAGE_BYTES = 4000;

export async function pushOfferAlert({ db, clock }: AppDeps, household: number, onOffer: readonly WatchedProduct[]): Promise<PushResult> {
  const { ntfyServerUrl, ntfyTopic } = getSettings(db, household);
  if (!ntfyTopic) return { status: 'disabled' };
  const news = onOffer
    .map((product) => ({ ...product, offers: product.offers.filter((offer) => !wasPushed(db, household, offer)) }))
    .filter((product) => product.offers.length > 0);
  if (news.length === 0) return { status: 'nothing_new' };

  try {
    await publish(`${ntfyServerUrl}/${encodeURIComponent(ntfyTopic)}`, title(news.length), message(news));
  } catch (error) {
    return { status: 'failed', error: reason(error) };
  }
  recordPushed(db, household, news.flatMap((product) => product.offers), clock.now());
  return { status: 'sent', products: news.length };
}

async function publish(url: string, titleText: string, message: string): Promise<void> {
  // Header values must be ASCII; the message is plain UTF-8.
  const response = await fetch(url, {
    method: 'POST',
    headers: { title: titleText, tags: 'shopping_cart' },
    body: message,
    // Following a redirect would turn the POST into a GET and look like success.
    redirect: 'manual',
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

/** `fetch` reports "fetch failed" and keeps the useful part (e.g. ECONNREFUSED) in `cause`. */
function reason(error: unknown): string {
  const { message, cause } = error as Error;
  return `ntfy: ${cause instanceof Error && cause.message ? cause.message : message}`;
}

function title(count: number): string {
  return `${count} Watched ${count === 1 ? 'Product' : 'Products'} on Offer`;
}

/** A line per Product, as many as fit. */
function message(products: readonly WatchedProduct[]): string {
  const lines: string[] = [];
  for (const product of products) {
    const next = line(product);
    if (Buffer.byteLength([...lines, next].join('\n')) > MAX_MESSAGE_BYTES) {
      return [...lines, `and ${products.length - lines.length} more: see the app`].join('\n');
    }
    lines.push(next);
  }
  return lines.join('\n');
}

/** e.g. "Campina Botergoud (250 g): AH voor 1.99 (until 13 Dec)". */
function line({ name, sizeText, offers }: WatchedProduct): string {
  return `${name}${sizeText ? ` (${sizeText})` : ''}: ${offers.map(offerText).join(', ')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function offerText({ store, description, validUntil }: WatchedOffer): string {
  const [, month, day] = validUntil.split('-').map(Number);
  return `${store.name} ${description} (until ${day} ${MONTHS[month! - 1]})`;
}
