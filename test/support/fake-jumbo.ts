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

/** `answer` gets the GraphQL query and variables of each request; it may throw, like a fetch that fails. */
export function fakeJumbo(answer: (query: string, variables: Record<string, unknown>) => Response = defaultAnswer) {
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
    return answer(query, variables);
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new JumboConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}

function defaultAnswer(query: string): Response {
  if (query.includes('OfferFolder')) return new Response(readRecording('jumbo-promotions.json'));
  return new Response(readRecording(query.includes('searchProducts') ? 'jumbo-search.json' : 'jumbo-products.json'));
}

/**
 * A Jumbo that sells exactly these skus at these prices (in cents): the answer to a products
 * request, with the shape of the recorded one (19 December 2026), where a sku Jumbo does not
 * know is `null`. The other fields of every product are those of the recording's first.
 */
export function jumboSelling(prices: Record<string, number>): (query: string, variables: Record<string, unknown>) => Response {
  const recorded = JSON.parse(readRecording('jumbo-products-unknown-sku.json')).data.p0;
  return (_query, variables) => {
    const data = Object.values(variables as Record<string, string>).map((sku, n) => {
      const price = prices[sku];
      return [`p${n}`, price === undefined ? null : { ...recorded, sku, price: { ...recorded.price, price } }];
    });
    return Response.json({ data: Object.fromEntries(data) });
  };
}

export const jumboRefs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'jumbo' as const, storeListingId }));
