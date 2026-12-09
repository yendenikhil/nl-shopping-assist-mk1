// A fake www.lidl.nl behind the real Lidl Connector: answers with the recorded offers page and
// logs every request, so no test touches the network.
import { FakeClock } from '../../src/clock.ts';
import { LidlConnector } from '../../src/price-sources/lidl/lidl-connector.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import { readRecording } from './recordings.ts';

export function fakeLidl(respond: () => Response = () => new Response(readRecording('lidl-aanbiedingen.html'))) {
  const clock = new FakeClock('2026-12-09T07:30:00Z');
  const sent: Array<{ url: string; at: number }> = [];
  const fetch = async (url: string) => {
    sent.push({ url, at: clock.now().getTime() });
    return respond();
  };
  const sleep = async (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  return { connector: new LidlConnector({ http: new PoliteHttp({ fetch, clock, sleep }) }), sent };
}
