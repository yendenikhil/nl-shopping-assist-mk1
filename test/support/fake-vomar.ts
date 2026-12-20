// A fake Vomar website API for the real VomarConnector: answers with recorded responses and logs
// every request, so no request leaves the machine.
import { FakeClock } from '../../src/clock.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { VomarConnector } from '../../src/price-sources/vomar/vomar-connector.ts';
import { readRecording } from './recordings.ts';

export interface SentVomarRequest {
  url: string;
  headers: Record<string, string>;
  at: number;
}

/**
 * The recorded answer for a request (19 December 2026). The department list is trimmed to three
 * main groups; only "Koken & Wonen" (40/404) has a recorded answer, the other two are empty here.
 * Brinta Havermout (118213) is the one product recorded by id; any other is unknown.
 */
export function recordedVomar(path: string): Response {
  if (path === '/api/departments') return new Response(readRecording('vomar-departments.json'));
  if (path === '/api/products?department=40&mainGroup=404') return new Response(readRecording('vomar-products-main-group.json'));
  if (path.startsWith('/api/products?')) return Response.json({ products: [], total: 0 });
  if (path === '/api/products/118213') return new Response(readRecording('vomar-product.json'));
  return new Response(readRecording('vomar-product-not-found.json'), { status: 404 });
}

/** `answer` gets the path and query of each request; it may throw, like a fetch that fails. */
export function fakeVomar(answer: (path: string) => Response = recordedVomar) {
  const clock = new FakeClock('2026-12-19T02:00:00Z');
  const sent: SentVomarRequest[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    sent.push({ url, headers: init?.headers as Record<string, string>, at: clock.now().getTime() });
    const { pathname, search } = new URL(url);
    return answer(pathname + search);
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new VomarConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}

export const vomarRefs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'vomar' as const, storeListingId }));
