// A fake Jumbo website GraphQL API for the real JumboConnector: answers with recorded responses
// and logs every request (headers included), so no request leaves the machine.
import { FakeClock } from '../../src/clock.ts';
import { JumboConnector } from '../../src/price-sources/jumbo/jumbo-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { readRecording } from './recordings.ts';

export interface SentJumboRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  query: string;
  variables: Record<string, unknown>;
  at: number;
}

export function fakeJumbo(answer: (query: string) => Response = defaultAnswer) {
  const clock = new FakeClock('2026-12-09T07:30:00Z');
  const sent: SentJumboRequest[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
    sent.push({
      method: init?.method ?? 'GET',
      url,
      headers: init?.headers as Record<string, string>,
      query,
      variables,
      at: clock.now().getTime(),
    });
    return answer(query);
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new JumboConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}

function defaultAnswer(query: string): Response {
  if (query.includes('OfferFolder')) return new Response(readRecording('jumbo-promotions.json'));
  return new Response(readRecording(query.includes('searchProducts') ? 'jumbo-search.json' : 'jumbo-products.json'));
}

export const jumboRefs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'jumbo' as const, storeListingId }));
