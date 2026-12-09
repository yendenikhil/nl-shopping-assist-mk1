import { FakeClock } from '../../src/clock.ts';
import { AhConnector } from '../../src/price-sources/ah/ah-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { readRecording } from './recordings.ts';

/** The sections recorded from AH's Bonus folder on 2026-12-09 (test/recordings/ah-bonus-*.json). */
const SECTIONS: Record<string, string> = {
  'Zuivel, eieren': 'ah-bonus-section-zuivel.json',
  'Fruit, verse sappen': 'ah-bonus-section-fruit.json',
  'Baby en kind': 'ah-bonus-section-baby.json',
};

/**
 * A fake AH that serves the recorded Offer folder over a fake fetch (no network). `urls` and
 * `times` log every request. `failSectionsWith` makes every section answer with that HTTP status.
 */
export function fakeAhFolder(options: { failSectionsWith?: number } = {}) {
  const clock = new FakeClock('2026-12-09T07:30:00Z');
  const urls: string[] = [];
  const times: number[] = [];
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    urls.push(url.pathname + url.search);
    times.push(clock.now().getTime());
    if (url.pathname.endsWith('/auth/token/anonymous')) return Response.json({ access_token: 'token-1' });
    if (url.pathname.endsWith('/bonuspage/v3/metadata')) return new Response(readRecording('ah-bonus-metadata.json'));
    if (url.pathname.endsWith('/bonuspage/v2/section')) {
      if (options.failSectionsWith) return new Response('boom', { status: options.failSectionsWith });
      const recording = SECTIONS[url.searchParams.get('category') ?? ''];
      // Sections nobody recorded are empty here; the real ones are in the metadata recording.
      return new Response(recording ? readRecording(recording) : '{"sectionType":"AH","bonusGroupOrProducts":[]}');
    }
    return new Response('not found', { status: 404 });
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const connector = new AhConnector({ http: new PoliteHttp({ fetch, clock, sleep }) });
  return { connector, urls, times };
}
