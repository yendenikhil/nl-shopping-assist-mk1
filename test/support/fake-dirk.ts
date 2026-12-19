// A fake Dirk web gateway for the real DirkConnector: answers with recorded responses and logs
// every request, so no request leaves the machine.
import { FakeClock } from '../../src/clock.ts';
import { DirkConnector } from '../../src/price-sources/dirk/dirk-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { readRecording } from './recordings.ts';

export interface SentDirkRequest {
  method: string;
  url: string;
  variables: Record<string, unknown>;
  at: number;
}

/** The Offer folder: the website's `offersBySection` over the recording of 2026-12-09 (a trimmed copy). */
const recordedFolder = () => new Response(readRecording('dirk-offers-by-section.json'));

export function fakeDirk(folderAnswer: () => Response = recordedFolder) {
  const clock = new FakeClock('2026-12-08T07:30:00Z');
  const sent: SentDirkRequest[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
    sent.push({ method: init?.method ?? 'GET', url, variables, at: clock.now().getTime() });
    if (query.includes('offersBySection')) return folderAnswer();
    return new Response(readRecording(query.includes('searchProducts') ? 'dirk-search.json' : 'dirk-branch-prices.json'));
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new DirkConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}

export const dirkRefs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'dirk' as const, storeListingId }));

export interface SentDirkRangeRequest {
  url: string;
  headers: Record<string, string>;
  /** The product ids asked for; undefined for the sitemap. */
  productIds?: number[];
  at: number;
}

/**
 * The recorded answers about the range (19 December 2026). The sitemap is trimmed to the products
 * 6, 9, 10, 11, 15 and 461. Prices are recorded for 6, 1473 and 2870 (the last two not in this
 * sitemap); any other id is answered `null` in its position, as Dirk does for one it does not sell.
 */
export function recordedDirkRange({ url, productIds }: Pick<SentDirkRangeRequest, 'url' | 'productIds'>): Response {
  if (!productIds) return new Response(readRecording('dirk-products-sitemap.xml'));
  const { data } = JSON.parse(readRecording('dirk-range-products.json')) as { data: { products: Array<{ productId: number }> } };
  const recorded = new Map(data.products.map((p) => [p.productId, p]));
  return Response.json({ data: { products: productIds.map((id) => recorded.get(id) ?? null) } });
}

/** `answer` gets each request; it may throw, like a fetch that fails. */
export function fakeDirkRange(answer: (request: SentDirkRangeRequest) => Response = recordedDirkRange) {
  const clock = new FakeClock('2026-12-19T02:00:00Z');
  const sent: SentDirkRangeRequest[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const body = init?.body
      ? (JSON.parse(String(init.body)) as { variables: { productIds?: number[] } })
      : undefined;
    const request = {
      url,
      headers: init?.headers as Record<string, string>,
      productIds: body?.variables.productIds,
      at: clock.now().getTime(),
    };
    sent.push(request);
    return answer(request);
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new DirkConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}
