import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { aListing } from './support/fake-price-source.ts';
import { createTestApp } from './support/test-app.ts';

const DIR = new URL('../migrations/', import.meta.url);
const REMOVE = '202612191940_remove-hand-entered-prices.sql';

const BOTER = 'Campina Botergoud gezouten';
const KOFFIE = 'Douwe Egberts Aroma Rood filterkoffie';
const HAGELSLAG = 'Venz Hagelslag puur';
const JAM = 'Hero Jam aardbei';

/**
 * A database holding hand-entered prices, each on a placeholder Listing `hand:<productId>` at Vomar:
 *  2 (Botergoud) the confirmed open Trip buys, and was rejected on it;
 *  4 (Koffie) was bought on the closed Trip, and is an Item's Listing and another's fallback;
 *  5 (Hagelslag) is an Item's Listing, and no Store has a real Listing of the Product;
 *  7 (Jam) nothing refers to.
 */
function databaseWithHandEnteredPrices(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  const run = (file: string) => db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  files.filter((f) => f < REMOVE).forEach(run);

  db.exec(`INSERT INTO products (id, brand, good_key, created_at) VALUES
    (1,'campina','botergoud','x'), (2,'douwe','koffie','x'), (3,'venz','hagelslag','x'), (4,'hero','jam','x')`);
  const insert = db.prepare(
    `INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id)
     VALUES (?, ?, ?, ?, ?, '250 g', '', ?, '2026-12-07T09:00:00.000Z', ?)`,
  );
  const history = db.prepare(
    `INSERT INTO price_history (listing_id, price_date, price_cents, recorded_at) VALUES (?, '2026-12-07', ?, 'x')`,
  );
  const listing = (id: number, store: string, storeListingId: string, name: string, priceCents: number, productId: number) => {
    insert.run(id, store, storeListingId, name, priceCents, name.toLowerCase(), productId);
    history.run(id, priceCents);
  };
  listing(1, 'ah', 'wi1', BOTER, 329, 1);
  listing(2, 'vomar', 'hand:1', BOTER, 319, 1);
  listing(3, 'dirk', '303', KOFFIE, 599, 2);
  listing(4, 'vomar', 'hand:2', KOFFIE, 549, 2);
  listing(5, 'vomar', 'hand:3', HAGELSLAG, 189, 3);
  listing(6, 'ah', 'wi6', JAM, 210, 4);
  listing(7, 'vomar', 'hand:4', JAM, 199, 4);

  db.exec(`INSERT INTO items (id, kind, listing_id, fallback_listing_id, quantity, picked, added_at) VALUES
    (1, 'product', 1, 4, 2, 0, '2026-12-01T09:00:00.000Z'),
    (2, 'product', 4, NULL, 1, 0, '2026-12-02T09:00:00.000Z'),
    (3, 'product', 5, NULL, 1, 0, '2026-12-03T09:00:00.000Z')`);
  db.exec(`INSERT INTO trips (id, status, created_at, confirmed_at, closed_at) VALUES
    (1, 'closed', '2026-12-04T09:00:00.000Z', '2026-12-04T09:00:00.000Z', '2026-12-04T12:00:00.000Z'),
    (2, 'confirmed', '2026-12-07T10:00:00.000Z', '2026-12-07T10:00:00.000Z', NULL)`);
  db.exec(`INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity, listing_id, store, product, reason, price_cents, effective_price_cents, ticked_at) VALUES
    (1, 2, 1, 1, 4, 'vomar', 'chosen', 'cheapest', 549, 549, '2026-12-04T11:00:00.000Z'),
    (2, 1, 2, 2, 2, 'vomar', 'chosen', 'cheapest', 319, 638, NULL)`);
  db.exec(`INSERT INTO trip_rejected_options (trip_id, item_id, listing_id) VALUES (2, 1, 2)`);

  // With foreign keys off while they run, as the migration runner does, so a migration may rebuild a table others point to.
  db.exec('PRAGMA foreign_keys = OFF');
  files.filter((f) => f >= REMOVE).forEach(run);
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

function migratedApp() {
  const db = databaseWithHandEnteredPrices();
  return { db, api: createTestApp({ db }) };
}

type Option = { store: { code: string }; priceCents: number; effectivePriceCents: number };

describe('Removing hand-entered prices', () => {
  it('keeps of the placeholder Listings only what an Item or Trip needs, without the saved price or its history', () => {
    const { db } = migratedApp();

    expect(db.prepare(`SELECT id FROM listings WHERE store_listing_id LIKE 'hand:%'`).all()).toEqual([]);
    expect(db.prepare('SELECT id, price_cents FROM listings ORDER BY id').all()).toEqual([
      { id: 1, price_cents: 329 },
      { id: 2, price_cents: 0 }, // the confirmed Trip buys it
      { id: 3, price_cents: 599 },
      { id: 4, price_cents: 0 }, // the closed Trip bought it
      { id: 5, price_cents: 0 }, // an Item with nothing else to stand for its Product
      { id: 6, price_cents: 210 },
    ]);
    expect(db.prepare('SELECT DISTINCT listing_id FROM price_history ORDER BY listing_id').all()).toEqual([
      { listing_id: 1 },
      { listing_id: 3 },
      { listing_id: 6 },
    ]);
  });

  it('loads the List, with Items moved onto a Store that really sells the Product', async () => {
    const { api } = migratedApp();

    const res = await api.get('/api/list');

    expect(res.status).toBe(200);
    const [boter, koffie, hagelslag] = res.body.items;
    expect(boter).toMatchObject({ product: { listingId: 1 }, fallback: { listingId: 3, priceCents: 599 } });
    expect(koffie).toMatchObject({ product: { listingId: 3, store: { code: 'dirk' }, priceCents: 599 } });
    expect(hagelslag).toMatchObject({ product: { listingId: 5, name: HAGELSLAG, priceCents: 0 } });
    expect(hagelslag.comparison).toBeNull();
  });

  it('loads the confirmed Trip as it was, and gives no Vomar option once it is planned again', async () => {
    const { api } = migratedApp();

    const trip = await api.get('/api/trips/2');

    expect(trip.status).toBe(200);
    expect(trip.body.storeLists).toEqual([
      expect.objectContaining({ store: { code: 'vomar', name: 'Vomar' }, totalCents: 638 }),
    ]);
    expect(trip.body.items[0].best).toMatchObject({ name: BOTER, priceCents: 319, effectivePriceCents: 638 });

    const draft = await api.post('/api/trips/2/back-to-draft');
    // AH's chosen Product, and Dirk's fallback one.
    expect(draft.body.items[0].options.map((o: Option) => o.store.code)).toEqual(['ah', 'dirk']);
    expect(draft.body.rejectedOptions).toEqual([]);
  });

  it('loads the closed Trip as it was', async () => {
    const { api } = migratedApp();

    const trip = await api.get('/api/trips/1');

    expect(trip.status).toBe(200);
    expect(trip.body.storeLists).toEqual([
      expect.objectContaining({ store: { code: 'vomar', name: 'Vomar' }, totalCents: 549 }),
    ]);
    expect(trip.body.items[0]).toMatchObject({ name: KOFFIE, best: { name: KOFFIE, priceCents: 549 } });
  });

  it('does not show what is left of them in search', async () => {
    const { api } = migratedApp();

    const res = await api.get('/api/search?q=venz');

    expect(res.body.results).toEqual([]);
  });

  it('lets a real Vomar Listing join the Product', async () => {
    const { api } = migratedApp();
    api.range.listings = [
      aListing({ store: 'ah', storeListingId: 'wi1', name: BOTER, sizeText: '250 g', priceCents: 329 }),
      aListing({ store: 'vomar', storeListingId: '900', name: BOTER, sizeText: '250 g', priceCents: 349 }),
    ];

    await api.refreshCatalogue();

    const [product] = (await api.get('/api/search?q=botergoud')).body.products;
    expect(product.listings.map((l: { store: { code: string } }) => l.store.code)).toEqual(['ah', 'vomar']);
  });
});
