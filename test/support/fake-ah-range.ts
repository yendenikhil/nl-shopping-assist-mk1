// A fake AH mobile API for the real AhConnector's Catalogue refresh: answers with recorded
// responses and logs every request, so no request leaves the machine.
import { FakeClock } from '../../src/clock.ts';
import { AhConnector } from '../../src/price-sources/ah/ah-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { readRecording } from './recordings.ts';

export interface SentAhRequest {
  /** Path and query. */
  path: string;
  at: number;
}

type RecordedProduct = { webshopId: number };

const recorded = (file: string) => JSON.parse(readRecording(file)) as { products: RecordedProduct[] };

/** A category answer of one page holding these products, in AH's shape. */
export const categoryAnswer = (products: unknown[], totalPages = 1) =>
  Response.json({ page: { size: 1000, totalElements: products.length, totalPages, number: 0 }, products });

/**
 * The recorded answer for a request (19 December 2026). "Groente, aardappelen" (6401) has two
 * recorded pages, trimmed to three products each; every other category holds only the first of
 * those here, as AH's categories overlap. By id it knows the three recorded assortment statuses
 * (210716 sold; 189766 and 230725 gone) and, like AH, leaves out any other id.
 */
export function recordedAh(path: string): Response {
  const url = new URL(path, 'https://api.ah.nl');
  if (url.pathname.endsWith('/auth/token/anonymous')) return new Response(readRecording('ah-token.json'));
  if (url.pathname.endsWith('/product/search/v2/products')) {
    const asked = url.searchParams.getAll('ids').map(Number);
    const known = JSON.parse(readRecording('ah-products-by-ids-assortment.json')) as RecordedProduct[];
    return Response.json(asked.flatMap((id) => known.find((p) => p.webshopId === id) ?? []));
  }
  if (url.pathname.endsWith('/product/search/v2')) {
    if (url.searchParams.get('taxonomyId') === '6401') {
      return new Response(readRecording(`ah-category-6401-page${url.searchParams.get('page')}.json`));
    }
    return categoryAnswer(recorded('ah-category-6401-page0.json').products.slice(0, 1));
  }
  return new Response('not found', { status: 404 });
}

/** `answer` gets the path and query of each request; it may throw, like a fetch that fails. */
export function fakeAhRange(answer: (path: string) => Response = recordedAh) {
  const clock = new FakeClock('2026-12-19T02:00:00Z');
  const sent: SentAhRequest[] = [];
  const fetch = async (input: string): Promise<Response> => {
    const { pathname, search } = new URL(input);
    sent.push({ path: pathname + search, at: clock.now().getTime() });
    return answer(pathname + search);
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new AhConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}

export const ahRefs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'ah' as const, storeListingId }));
