import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { createMember } from '../../../src/features/members/members.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// #135, ADR-0012: Owners run the Installation. Only they change the allowed Stores, create and delete
// Households, remove any Member and make a Member an Owner. Tested at the HTTP seam, as the other
// member features are: the Owner is "Member of Household 1", a plain Member is Household 2's.

const PASSWORD = 'correct horse battery';
const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

async function installation() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const owner = createTestApp({ db, listings: [boter, melk] });
  await owner.refreshCatalogue();
  const anna = createMember(db, { household: 2, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
  const member = createTestApp({ db, householdId: 2 }); // "Member of Household 2", not an Owner
  const stranger = createTestApp({ db, signedIn: false });
  return { db, owner, member, stranger, anna };
}

describe('allowed Stores', () => {
  it('only an Owner changes them; a Member gets 403 and the Stores stay', async () => {
    const { owner, member } = await installation();

    const refused = await member.patch('/api/settings/stores', { allowed: ['ah'] });
    expect(refused.status).toBe(403);
    const stores = (await owner.get('/api/settings/stores')).body.stores as Array<{ code: string; allowed: boolean }>;
    expect(stores.filter((s) => s.allowed).map((s) => s.code).sort()).toEqual(['ah', 'dirk']);

    expect((await owner.patch('/api/settings/stores', { allowed: ['ah'], used: ['ah'] })).status).toBe(200);
  });

  it("still lets a Member choose their Household's Stores", async () => {
    const { member } = await installation();
    expect((await member.patch('/api/settings/stores', { used: ['ah'] })).status).toBe(200);
  });
});

describe('Households', () => {
  it("an Owner sees every Household's name and Members' names, never their List", async () => {
    const { owner } = await installation();
    const res = await owner.get('/api/households');

    expect(res.status).toBe(200);
    expect(res.body.households).toEqual([
      { id: 1, name: 'Our household', you: true, members: [{ id: 1, name: 'Member of Household 1', owner: true, you: true }] },
      expect.objectContaining({ id: 2, name: 'The neighbours', you: false }),
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/item|trip|match/i);
  });

  it('is not offered to a Member', async () => {
    const { member, stranger } = await installation();
    expect((await member.get('/api/households')).status).toBe(403);
    expect((await member.post('/api/households')).status).toBe(403);
    expect((await member.delete('/api/households/1')).status).toBe(403);
    expect((await stranger.get('/api/households')).status).toBe(401);
  });

  it("deleting one removes it, its Members' sign-ins and its data, and leaves the others", async () => {
    const { db, owner, member } = await installation();
    const found = (await member.get('/api/search?q=melk')).body.results[0];
    await member.post('/api/list/items', { listingId: found.id });
    await member.post('/api/trips');
    const mine = (await owner.get('/api/list')).body.items;

    const res = await owner.delete('/api/households/2');

    expect(res.status).toBe(200);
    expect((await member.get('/api/settings')).status).toBe(401);
    for (const table of ['items', 'trips', 'household_stores', 'settings', 'members']) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE household_id = 2`).get(), table).toEqual({ n: 0 });
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM households WHERE id = 2').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM sign_ins').get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM members WHERE name IN ('Anna', 'Member of Household 2')").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM members WHERE name = 'Member of Household 1'").get()).toEqual({ n: 1 });
    expect((await owner.get('/api/list')).body.items).toEqual(mine);
    expect(db.prepare('SELECT COUNT(*) AS n FROM listings').get()!.n).toBeGreaterThan(0);
  });

  it('cannot delete the Household of the last Owner, and 404s for an unknown one', async () => {
    const { db, owner } = await installation();
    expect((await owner.delete('/api/households/1')).status).toBe(400);
    expect((await owner.delete('/api/households/99')).status).toBe(404);
    expect(db.prepare('SELECT COUNT(*) AS n FROM households').get()).toEqual({ n: 2 });
  });
});

describe('a new-Household Invitation', () => {
  async function invited() {
    const ctx = await installation();
    ctx.db.prepare("DELETE FROM allowed_stores WHERE store = 'dirk'").run();
    const { token } = (await ctx.owner.post('/api/households')).body as { token: string; expiresAt: string };
    return { ...ctx, token };
  }

  it('is made by an Owner, for 7 days, and stores only its hash', async () => {
    const { db, owner } = await installation();
    const made = await owner.post('/api/households');
    expect(made.status).toBe(201);
    expect(made.body.expiresAt).toBe('2026-12-15T09:00:00.000Z');
    expect(JSON.stringify(db.prepare('SELECT * FROM invitations').all())).not.toContain(made.body.token);
    expect(db.prepare('SELECT household_id FROM invitations').get()).toEqual({ household_id: null });
  });

  it("has a page like the first start's: who runs the Installation, the Stores with products, an unallowed one marked", async () => {
    const { stranger, token } = await invited();
    const page = await stranger.get(`/api/invitations/${token}`);

    expect(page.status).toBe(200);
    expect(page.body).toEqual({
      invitedBy: 'Member of Household 1',
      newHousehold: true,
      owners: ['Member of Household 1'],
      stores: expect.arrayContaining([
        { code: 'ah', name: 'AH', allowed: true, products: 1 },
        { code: 'dirk', name: 'Dirk', allowed: false, products: 1 },
        { code: 'vomar', name: 'Vomar', allowed: false, products: 0 },
      ]),
    });
  });

  it('with one button makes the Household and its first Member (not an Owner), who is signed in and uses the ticked Stores', async () => {
    const { db, stranger, token } = await invited();

    const joined = await stranger.post(`/api/invitations/${token}`, { household: 'The Bakers', name: 'Bo', password: PASSWORD, stores: ['ah'] });

    expect(joined.status).toBe(201);
    expect(joined.body).toEqual({ name: 'Bo', household: 'The Bakers' });
    expect(db.prepare("SELECT h.name AS household, m.is_owner FROM members m JOIN households h ON h.id = m.household_id WHERE m.name = 'Bo'").get()).toEqual({
      household: 'The Bakers',
      is_owner: 0,
    });
    const stores = (await stranger.get('/api/settings/stores')).body.stores as Array<{ code: string; used: boolean }>;
    expect(stores.filter((s) => s.used).map((s) => s.code)).toEqual(['ah']);
    expect((await stranger.get('/api/list')).body.items).toEqual([]);
  });

  it('refuses an unallowed Store, a missing Household name or no Store, and stays usable; then works once only', async () => {
    const { stranger, token } = await invited();
    const base = { household: 'The Bakers', name: 'Bo', password: PASSWORD, stores: ['ah'] };

    expect((await stranger.post(`/api/invitations/${token}`, { ...base, stores: ['dirk'] })).status).toBe(400);
    expect((await stranger.post(`/api/invitations/${token}`, { ...base, stores: [] })).status).toBe(400);
    expect((await stranger.post(`/api/invitations/${token}`, { ...base, household: ' ' })).status).toBe(400);
    expect((await stranger.post(`/api/invitations/${token}`, base)).status).toBe(201);
    expect((await stranger.post(`/api/invitations/${token}`, { ...base, name: 'Cy' })).status).toBe(404);
  });
});

describe('Members, for an Owner', () => {
  it("removes any Household's Member; a plain Member cannot remove another Household's", async () => {
    const { db, owner, member, anna } = await installation();
    const bo = createMember(db, { household: 1, name: 'Bo', passwordHash: 'x', owner: false, now: new Date() });

    expect((await member.delete(`/api/members/${bo}`)).status).toBe(404);
    expect((await owner.delete(`/api/members/${anna}`)).status).toBe(200);
    expect(db.prepare('SELECT COUNT(*) AS n FROM members WHERE id = ?').get(anna)).toEqual({ n: 0 });
  });

  it('makes a Member an Owner and takes it away again; a Member cannot, and nobody can unmake the last Owner', async () => {
    const { owner, member, anna, db } = await installation();

    expect((await member.put(`/api/members/${anna}/owner`, { owner: true })).status).toBe(403);
    expect((await owner.put(`/api/members/${anna}/owner`, { owner: true })).status).toBe(200);
    expect(db.prepare('SELECT is_owner FROM members WHERE id = ?').get(anna)).toEqual({ is_owner: 1 });
    const self = db.prepare("SELECT id FROM members WHERE name = 'Member of Household 2'").get()!.id;
    expect((await member.get('/api/households')).status).toBe(403);
    await owner.put(`/api/members/${self}/owner`, { owner: true });
    expect((await member.get('/api/households')).status).toBe(200);

    expect((await owner.put(`/api/members/${anna}/owner`, { owner: false })).status).toBe(200);
    expect((await owner.put(`/api/members/${self}/owner`, { owner: false })).status).toBe(200);
    const last = await owner.put('/api/members/1/owner', { owner: false });
    expect(last.status).toBe(400);
    expect(db.prepare('SELECT is_owner FROM members WHERE id = 1').get()).toEqual({ is_owner: 1 });
  });

  it('knows whether the signed-in Member is an Owner, so pages offer only what they may', async () => {
    const { owner, member } = await installation();
    expect((await owner.get('/api/members')).body.youAreOwner).toBe(true);
    expect((await member.get('/api/members')).body.youAreOwner).toBe(false);
  });
});
