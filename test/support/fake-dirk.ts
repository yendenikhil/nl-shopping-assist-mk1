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

export function fakeDirk() {
  const clock = new FakeClock('2026-12-08T07:30:00Z');
  const sent: SentDirkRequest[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
    sent.push({ method: init?.method ?? 'GET', url, variables, at: clock.now().getTime() });
    return new Response(readRecording(query.includes('searchProducts') ? 'dirk-search.json' : 'dirk-branch-prices.json'));
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new DirkConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, sent };
}

export const dirkRefs = (...ids: string[]) => ids.map((storeListingId) => ({ store: 'dirk' as const, storeListingId }));
