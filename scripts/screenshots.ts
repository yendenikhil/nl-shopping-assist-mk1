/**
 * Takes the phone-sized screenshots of the README and the guides into docs/images/.
 *
 * Run by hand before a release, never in CI:   npm run screenshots
 *
 * It starts the app in this process on a throwaway database, with stand-in Connectors that
 * answer with invented products and prices (the Stores are never asked), makes an Owner and a
 * Household, fills the Catalogue, the Offers and a List, and drives the pages with Playwright.
 * With `--serve` it only serves the demo, for looking at the pages by hand.
 * Playwright is not a dependency of the project: it must be installed on your machine, with a
 * browser (`npx playwright install chromium`). If `require('playwright')` does not find it, set
 * NODE_PATH to the node_modules folder that holds it.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from '../src/app.ts';
import { systemClock } from '../src/clock.ts';
import { openDatabase } from '../src/db/database.ts';
import type { AppDeps } from '../src/deps.ts';
import { refreshCatalogue } from '../src/features/catalogue/catalogue-refresh.ts';
import { upsertListing } from '../src/features/catalogue/listings.ts';
import { fetchOffersDaily } from '../src/features/offers/offer-fetch.ts';
import type { SourceListing } from '../src/price-sources/price-source.ts';
import type { StoreCode } from '../src/stores.ts';
import { aFolderOffer, aListing, anOffer, FakeConnector } from '../test/support/fake-price-source.ts';

const root = resolve(import.meta.dirname, '..');
const images = join(root, 'docs/images');
const port = 3917;
const origin = `http://127.0.0.1:${port}`;

// Everything below is invented: products, brands, prices and names.
const products = [
  { name: 'Dagvers halfvolle melk', size: '1 l', ean: '8700000000011', cents: { ah: 129, jumbo: 125, dirk: 119, vomar: 122 } },
  { name: 'Dagvers boter', size: '250 g', ean: '8700000000028', cents: { ah: 279, jumbo: 269, dirk: 259, vomar: 275 } },
  { name: 'Molenaar spaghetti', size: '500 g', ean: '8700000000035', cents: { ah: 189, jumbo: 179, dirk: 165, vomar: 185 } },
  { name: 'Molenaar penne', size: '500 g', ean: '8700000000042', cents: { ah: 189, jumbo: 179, dirk: 169, vomar: 185 } },
  { name: 'Brandt koffiebonen', size: '500 g', ean: '8700000000059', cents: { ah: 649, jumbo: 629, dirk: 599, vomar: 639 } },
  { name: 'Brandt filterkoffie', size: '250 g', ean: '8700000000066', cents: { ah: 349, jumbo: 339, dirk: 319, vomar: 345 } },
  { name: 'Groenhof tomatenpuree', size: '140 g', ean: '8700000000073', cents: { ah: 99, jumbo: 95, dirk: 89, vomar: 99 } },
  { name: 'Groenhof tuinbonen', size: '400 g', ean: '8700000000080', cents: { ah: 129, jumbo: 125, dirk: 115, vomar: 129 } },
  { name: 'Zonnig appelsap', size: '1 l', ean: '8700000000097', cents: { ah: 159, jumbo: 149, dirk: 139, vomar: 155 } },
  { name: 'Zonnig sinaasappelsap', size: '1 l', ean: '8700000000103', cents: { ah: 169, jumbo: 159, dirk: 149, vomar: 165 } },
  { name: 'Schoonmaker toiletpapier', size: '8 rollen', ean: '8700000000110', cents: { ah: 349, jumbo: 329, dirk: 299, vomar: 339 } },
  { name: 'Schoonmaker afwasmiddel', size: '500 ml', ean: '8700000000127', cents: { ah: 199, jumbo: 189, dirk: 169, vomar: 195 } },
] as const;
const stores: StoreCode[] = ['ah', 'jumbo', 'dirk', 'vomar'];
const filler = (store: StoreCode): SourceListing[] =>
  Array.from({ length: 60 }, (_, i) => aListing({ store, storeListingId: `x${i}`, name: `Overig artikel ${i + 1}`, priceCents: 100 + i }));
const listingsOf = (store: StoreCode): SourceListing[] => [
  ...products.map((p, i) => aListing({ store, storeListingId: `${store}-${i}`, name: p.name, sizeText: p.size, ean: p.ean, priceCents: p.cents[store] })),
  ...filler(store),
];

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'nlsa-screenshots-'));
  mkdirSync(images, { recursive: true });
  try {
    const db = openDatabase(join(dir, 'demo.db'));
    const now = systemClock.now();
    const monday = new Date(now.getTime() - ((now.getUTCDay() + 6) % 7) * 86_400_000);
    const day = (offset: number) => new Date(monday.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    const connectors = stores.map((store) => {
      const listings = listingsOf(store);
      const sale = (i: number) => listings[i]!;
      const offers = [
        anOffer(sale(0), { mechanism: { kind: 'straight_price', priceCents: 99 }, description: 'voor 0.99', validFrom: day(0), validUntil: day(6) }),
        anOffer(sale(4), { mechanism: { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 }, description: '2e halve prijs', validFrom: day(0), validUntil: day(6) }),
      ];
      const connector = new FakeConnector(store, listings, offers).serveRange(listings).serveFolder([
        aFolderOffer({ store, name: products[0].name, storeListingId: `${store}-0`, mechanism: { kind: 'straight_price', priceCents: 99 }, description: 'voor 0.99', validFrom: day(0), validUntil: day(6) }),
        aFolderOffer({ store, name: products[4].name, storeListingId: `${store}-4`, mechanism: { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 }, description: '2e halve prijs', validFrom: day(0), validUntil: day(6) }),
        aFolderOffer({ store, name: 'Alle fruitsappen', mechanism: { kind: 'straight_price', priceCents: 119 }, description: 'voor 1.19', validFrom: day(0), validUntil: day(6) }),
      ]);
      return connector;
    });
    const deps: AppDeps = { db, clock: systemClock, priceSources: { connectors }, setupCode: 'DEMO-CODE' };
    const app = createApp(deps);
    app.use('/*', serveStatic({ root: join(root, 'public') }));
    const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' });

    const call = async (method: string, path: string, body?: unknown, cookie?: string) => {
      const res = await fetch(origin + path, {
        method,
        headers: { 'content-type': 'application/json', origin, ...(cookie ? { cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
      return { res, body: text ? JSON.parse(text) : undefined };
    };

    const setup = await call('POST', '/api/setup', { code: 'DEMO-CODE', household: 'Familie De Vries', name: 'Sanne', password: 'a made-up password', stores });
    const cookie = /nlsa_session=[^;]+/.exec(setup.res.headers.get('set-cookie') ?? '')![0];

    // The Catalogue and the Offers, as a refresh and the daily fetch would leave them.
    for (const store of stores) {
      if (store === 'jumbo') for (const listing of listingsOf(store)) upsertListing(db, listing, now);
      await refreshCatalogue(deps, store);
    }
    await fetchOffersDaily(deps);

    // A List of a few Items, a second Member, and a Trip.
    const search = async (q: string) => (await call('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, cookie)).body.results as Array<{ id: number; name: string }>;
    for (const [q, quantity] of [['halfvolle melk', 2], ['boter', 1], ['spaghetti', 1], ['koffiebonen', 1], ['tomatenpuree', 3], ['toiletpapier', 1], ['appelsap', 1]] as const) {
      const found = (await search(q))[0]!;
      await call('POST', '/api/list/items', { listingId: found.id, quantity }, cookie);
    }
    await call('POST', '/api/trips', undefined, cookie);

    if (process.argv.includes('--serve')) {
      // Only serve the demo, for looking at the pages by hand: sign in as Sanne with "a made-up password".
      console.log(`Demo at ${origin} (sign in as Sanne, password "a made-up password"); Ctrl-C to stop`);
      await new Promise(() => {});
    }
    const require = createRequire(import.meta.url);
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await context.addCookies([{ name: 'nlsa_session', value: cookie.split('=')[1]!, url: origin }]);
    const page = await context.newPage();
    const shots: Array<[string, string]> = [
      ['list', '/list.html'],
      ['trip', '/trip.html'],
      ['offers', '/offers.html'],
      ['search', '/'],
      ['review', '/review.html'],
      ['more', '/more.html'],
      ['settings', '/settings.html'],
      ['activity', '/activity.html'],
    ];
    for (const [name, path] of shots) {
      await page.goto(origin + path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(images, `${name}.png`) });
      console.log(`docs/images/${name}.png`);
    }
    await browser.close();
    server.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
}

await main();
