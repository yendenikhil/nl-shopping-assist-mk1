// Seam 1 over a database that used Lidl: the real app on it, once the Lidl removal has run.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { FakeConnector } from './support/fake-price-source.ts';
import { createTestApp } from './support/test-app.ts';

const DIR = new URL('../migrations/', import.meta.url);
const REMOVAL = '202612191939_remove-lidl.sql';
const migrationFiles = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
// With foreign keys off while they run, as the migration runner does, so a migration may rebuild a table others point to.
function apply(db: DatabaseSync, files: string[]): void {
  db.exec('PRAGMA foreign_keys = OFF');
  files.forEach((file) => db.exec(readFileSync(new URL(file, DIR), 'utf8')));
  db.exec('PRAGMA foreign_keys = ON');
}

const SEEN = '2026-12-08T06:00:00.000Z';

/**
 * The household's database before Lidl left: a closed Trip (1) that bought at Lidl, a confirmed
 * open Trip (2) with two Lidl Store list Items, and Items on the List with Listings at Lidl.
 */
const SEED = `
INSERT INTO products (id, brand, good_key, created_at) VALUES
  (1,'calve','a','x'), (2,'kiwi','b','x'), (3,'duyvis','c','x'), (4,'douwe','d','x'),
  (5,'tripel','e','x'), (6,'braad','f','x'), (7,'gouda','g','x'), (8,'blond','h','x');
INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id) VALUES
  (1, 'ah',    'a1', 'Calvé Pindakaas',        359, '350 g', 'https://ah/1',   'calve pindakaas',        '${SEEN}', 1),
  (2, 'lidl',  'l2', 'Calvé Pindakaas',        318, '350 g', 'https://lidl/2', 'calve pindakaas',        '${SEEN}', 1),
  (3, 'lidl',  'l3', 'Kiwi gold schaal',       299, '750 g', 'https://lidl/3', 'kiwi gold schaal',       '${SEEN}', 2),
  (4, 'lidl',  'l4', 'Duyvis Borrelnootjes',   200, '300 g', 'https://lidl/4', 'duyvis borrelnootjes',   '${SEEN}', 3),
  (5, 'ah',    'a5', 'Duyvis Borrelnootjes',   250, '300 g', 'https://ah/5',   'duyvis borrelnootjes',   '${SEEN}', 3),
  (6, 'ah',    'a6', 'Douwe Egberts Aroma',    500, '500 g', 'https://ah/6',   'douwe egberts aroma',    '${SEEN}', 4),
  (7, 'lidl',  'l7', 'Tripel',                 599, '0.3 L', 'https://lidl/7', 'tripel',                 '${SEEN}', 5),
  (8, 'lidl',  'l8', 'Braadworsten',           316, '400 g', 'https://lidl/8', 'braadworsten',           '${SEEN}', 6),
  (9, 'lidl',  'l9', 'Goudse kaas jong',       450, '500 g', 'https://lidl/9', 'goudse kaas jong',       '${SEEN}', 7),
  (10, 'jumbo','j10','Tripel Blond',           649, '0.3 L', 'https://jumbo/10','tripel blond',          '${SEEN}', 8);
INSERT INTO price_history (listing_id, price_date, price_cents, recorded_at) VALUES
  (1, '2026-12-07', 359, '${SEEN}'), (2, '2026-11-20', 349, '${SEEN}'), (2, '2026-11-21', 349, '${SEEN}'),
  (3, '2026-12-07', 299, '${SEEN}'), (7, '2026-12-07', 599, '${SEEN}');
INSERT INTO offers (listing_id, mechanism, description, valid_from, valid_until, loyalty_card, fetched_at) VALUES
  (2, '{"kind":"straight_price","priceCents":279}', 'Lidl Plus', '2026-12-07', '2026-12-13', 'lidl_plus', '${SEEN}'),
  (3, '{"kind":"straight_price","priceCents":199}', '-33%', '2026-12-07', '2026-12-13', NULL, '${SEEN}');
INSERT INTO pushed_offers (listing_id, valid_from, valid_until, mechanism, pushed_at) VALUES
  (2, '2026-12-07', '2026-12-13', '{}', '${SEEN}');
INSERT INTO matches (listing_id, product_id, status, score, differences, created_at) VALUES
  (2, 1, 'auto', 1, '[]', 'x'),
  (10, 5, 'pending', 0.7, '[]', 'x'),
  (7, 8, 'pending', 0.7, '[]', 'x');

INSERT INTO items (id, kind, listing_id, fallback_listing_id, quantity, picked, added_at, removed_at) VALUES
  (1, 'product', 2, NULL, 2, 0, '2026-12-01T00:00:00Z', NULL),
  (2, 'product', 3, NULL, 1, 0, '2026-12-01T00:00:01Z', NULL),
  (3, 'product', 4, NULL, 1, 0, '2026-12-01T00:00:02Z', NULL),
  (4, 'product', 6, 7,    1, 0, '2026-12-01T00:00:03Z', NULL),
  (5, 'product', 8, NULL, 1, 0, '2026-12-01T00:00:04Z', '2026-12-02T00:00:00Z'),
  (6, 'product', 9, NULL, 1, 0, '2026-12-01T00:00:05Z', NULL);
INSERT INTO item_rejected_suggestions (item_id, suggestion_id, rejected_at) VALUES (5, 'upsize-1', 'x');

INSERT INTO trips (id, status, created_at, confirmed_at, closed_at) VALUES
  (1, 'closed', '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z'),
  (2, 'confirmed', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z', NULL);
INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity, listing_id, store, product, reason, price_cents,
  effective_price_cents, offer, ticked_at) VALUES
  (1, 1, 2, 2, 2, 'lidl', 'chosen', 'cheapest', 318, 558,
   '{"mechanism":{"kind":"straight_price","priceCents":279},"description":"Lidl Plus","validFrom":"2026-11-30","validUntil":"2026-12-06","loyaltyCard":"lidl_plus"}',
   '2026-12-01T11:00:00Z'),
  (2, 1, 2, 2, 2, 'lidl', 'chosen', 'cheapest', 318, 636, NULL, NULL),
  (2, 6, 1, 1, 9, 'lidl', 'chosen', 'cheapest', 450, 450, NULL, NULL);

INSERT INTO broken_connectors (store, broken_since, error) VALUES ('lidl', '${SEEN}', 'HTTP 503');
INSERT INTO settings (key, value) VALUES ('homeBranches', '{"lidl":"Sierplein","ah":"Gelderlandplein"}'), ('storeCap', '5');
`;

function migratedDatabase(seed = SEED): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  apply(db, migrationFiles.filter((file) => file < REMOVAL));
  db.exec(seed);
  apply(db, migrationFiles.filter((file) => file >= REMOVAL));
  return db;
}

function migratedApp() {
  const db = migratedDatabase();
  const ah = new FakeConnector('ah');
  return { db, ah, api: createTestApp({ db, connectors: [ah] }) };
}

describe('removing Lidl from a database that used it', () => {
  it('shows a closed Trip with the same Items, Store and prices as before', async () => {
    const { api } = migratedApp();

    const { body: trip } = await api.get('/api/trips/1');

    const bought = {
      name: 'Calvé Pindakaas',
      store: { code: 'lidl', name: 'Lidl' },
      priceCents: 318,
      effectivePriceCents: 558,
      usualPriceCents: 349,
      offer: expect.objectContaining({ description: 'Lidl Plus', loyaltyCard: 'lidl_plus' }),
      url: 'https://lidl/2',
    };
    expect(trip.items).toEqual([expect.objectContaining({ itemId: 1, quantity: 2, best: expect.objectContaining(bought) })]);
    expect(trip.storeLists).toEqual([
      expect.objectContaining({ store: { code: 'lidl', name: 'Lidl' }, totalCents: 558, items: [expect.objectContaining({ ticked: true })] }),
    ]);
    expect(trip.totalCents).toBe(558);
    expect((await api.get('/api/purchases')).body.purchases).toEqual([
      expect.objectContaining({ name: 'Calvé Pindakaas', store: { code: 'lidl', name: 'Lidl' }, priceCents: 318 }),
    ]);
  });

  it('keeps only the Lidl data a Trip or a List Item still needs', () => {
    const { db } = migratedApp();
    const column = (sql: string) => db.prepare(sql).all().map((row) => Object.values(row)[0]);

    // 2: bought on a Trip. 3: the only Listing of a List Item. 9: on the open Trip.
    expect(column("SELECT id FROM listings WHERE store = 'lidl' ORDER BY id")).toEqual([2, 3, 9]);
    expect(column('SELECT DISTINCT listing_id FROM price_history ORDER BY 1')).toEqual([1, 2]);
    expect(column('SELECT COUNT(*) FROM offers')).toEqual([0]);
    expect(column('SELECT COUNT(*) FROM matches')).toEqual([0]);
    expect(column('SELECT COUNT(*) FROM pushed_offers')).toEqual([0]);
    expect(column('SELECT id FROM items ORDER BY id')).toEqual([1, 2, 3, 4, 6]);
    // 9: the Listing a later migration (#126) put on a Product of its own, as only a hand link held it to its Product.
    expect(column('SELECT id FROM products ORDER BY id')).toEqual([1, 2, 3, 4, 7, 8, 9]);
  });

  it('has no Lidl in search, autocomplete, Offers, Review, Linked, warnings or Settings', async () => {
    const { api } = migratedApp();

    for (const query of ['pindakaas', 'kiwi', 'goudse']) {
      const { body: search } = await api.get(`/api/search?q=${query}`);
      expect(search.results.filter((l: { store: { code: string } }) => l.store.code === 'lidl')).toEqual([]);
      expect(JSON.stringify(search.products)).not.toContain('lidl');
      expect(JSON.stringify((await api.get(`/api/list/autocomplete?q=${query}`)).body)).not.toContain('lidl');
    }
    expect((await api.get('/api/offers')).body.offers).toEqual([]);
    expect((await api.get('/api/matches/review?scope=all')).body.total).toBe(0);
    expect((await api.get('/api/matches/linked')).body.products).toEqual([]);
    expect((await api.get('/api/connectors')).body.broken).toEqual([]);
    api.clock.set('2027-01-08T09:00:00Z');
    expect(JSON.stringify((await api.get('/api/catalogue/status')).body)).not.toContain('lidl');
    expect((await api.get('/api/settings')).body).toMatchObject({ homeBranches: { ah: 'Gelderlandplein' }, storeCap: 4 });
  });

  it('loads every List Item, with another Store\'s Listing where there is one', async () => {
    const { api } = migratedApp();

    const { body } = await api.get('/api/list');

    const items = new Map(body.items.map((item: { id: number }) => [item.id, item]));
    // Only ever sold at Lidl: still there, with nothing to compare.
    expect(items.get(2)).toMatchObject({ product: { name: 'Kiwi gold schaal' }, comparison: null });
    // On no Trip and sold at AH too: it is that Listing now.
    expect(items.get(3)).toMatchObject({ product: { listingId: 5, store: { code: 'ah' } } });
    // A fallback only Lidl sold is gone.
    expect(items.get(4)).toMatchObject({ product: { listingId: 6 }, fallback: null });
    expect((await api.delete('/api/list/items/2')).status).toBe(204);
    expect((await api.get('/api/list')).body.items.map((item: { id: number }) => item.id)).toEqual([1, 3, 4, 6]);
  });

  it('adds to the Item already there when the same Product is added from another Store', async () => {
    const { api } = migratedApp();

    const added = await api.post('/api/list/items', { listingId: 1 });

    expect(added.body).toMatchObject({ id: 1, quantity: 3 });
  });

  it('refuses a Lidl Listing for the List', async () => {
    const { api } = migratedApp();

    expect((await api.post('/api/list/items', { listingId: 3 })).status).toBe(400);
  });

  it('plans an open Trip with Lidl options again, at the other Stores', async () => {
    const { api, ah } = migratedApp();

    const res = await api.post('/api/trips/2/price-check');

    expect(res.status).toBe(200);
    expect(res.body.storeLists).toEqual([expect.objectContaining({ store: { code: 'ah', name: 'AH' } })]);
    expect(res.body.items).toEqual([expect.objectContaining({ itemId: 1, best: expect.objectContaining({ listingId: 1 }) })]);
    expect(res.body.notMatched).toEqual([expect.objectContaining({ itemId: 6, reason: 'no_listing' })]);
    expect(ah.requestedRefs.flat().every((ref) => ref.store === 'ah')).toBe(true);
  });
});

/**
 * Items on the List with a hand-entered price (#73) for a Product Lidl also sold. A closed Trip
 * bought the Lidl Listings, so they outlive the Lidl removal, and they are the latest seen.
 */
const HAND_ENTERED_SEED = `
INSERT INTO products (id, brand, good_key, created_at) VALUES (1,'hero','a','x'), (2,'venz','b','x');
INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id) VALUES
  (1, 'lidl',  'l1',     'Hero Jam',       189, '340 g', 'https://lidl/1', 'hero jam',       '${SEEN}', 1),
  (2, 'vomar', 'hand:1', 'Hero Jam',       199, '340 g', '',               'hero jam',       '${SEEN}', 1),
  (3, 'lidl',  'l3',     'Venz Hagelslag', 179, '400 g', 'https://lidl/3', 'venz hagelslag', '${SEEN}', 2),
  (4, 'vomar', 'hand:2', 'Venz Hagelslag', 189, '400 g', '',               'venz hagelslag', '${SEEN}', 2),
  (5, 'ah',    'a5',     'Venz Hagelslag', 219, '400 g', 'https://ah/5',   'venz hagelslag', '2026-12-01T06:00:00.000Z', 2);
INSERT INTO items (id, kind, listing_id, fallback_listing_id, quantity, picked, added_at, removed_at) VALUES
  (1, 'product', 1, NULL, 1, 0, '2026-12-01T00:00:00Z', '2026-12-01T12:00:00Z'),
  (2, 'product', 3, NULL, 1, 0, '2026-12-01T00:00:01Z', '2026-12-01T12:00:00Z'),
  (3, 'product', 2, NULL, 1, 0, '2026-12-02T00:00:00Z', NULL),
  (4, 'product', 4, 2,    1, 0, '2026-12-02T00:00:01Z', NULL);
INSERT INTO trips (id, status, created_at, confirmed_at, closed_at) VALUES
  (1, 'closed', '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z');
INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity, listing_id, store, product, reason, price_cents, effective_price_cents, ticked_at) VALUES
  (1, 1, 1, 1, 1, 'lidl', 'chosen', 'cheapest', 189, 189, '2026-12-01T11:00:00Z'),
  (1, 2, 1, 1, 3, 'lidl', 'chosen', 'cheapest', 179, 179, '2026-12-01T11:00:00Z');
`;

describe('removing Lidl, then hand-entered prices', () => {
  it('never moves a List Item or its fallback onto a Lidl Listing kept for a past Trip', async () => {
    const api = createTestApp({ db: migratedDatabase(HAND_ENTERED_SEED) });

    const { body } = await api.get('/api/list');

    const items = new Map(body.items.map((item: { id: number }) => [item.id, item]));
    // Only Lidl really sold the Product: the Item keeps the retired Listing, as with no real one.
    expect(items.get(3)).toMatchObject({ product: { listingId: 2, store: { code: 'vomar' } }, comparison: null });
    // AH still sells it, though Lidl's was seen later. The fallback keeps its retired Listing.
    expect(items.get(4)).toMatchObject({ product: { listingId: 5, store: { code: 'ah' } }, fallback: { listingId: 2 } });
  });
});
