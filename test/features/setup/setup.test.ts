import { describe, expect, it } from 'vitest';
import { verifyPassword } from '../../../src/features/members/passwords.ts';
import { announceSetupCode, newSetupCode } from '../../../src/features/members/setup-code.ts';
import { openDatabase } from '../../../src/db/database.ts';
import { FakeConnector, aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0012 and #131: until an Owner exists the app opens on a setup page that needs the code from
// the container log, makes the first Owner and their Household, and signs them in.

const CODE = '0123-4567-89AB-CDEF-GHJK-MNPQ-RS';
const PASSWORD = 'correct horse battery';
const freshInstall = () => createTestApp({ setupCode: CODE, stores: { allowed: [], chosen: [] }, connectors: [new FakeConnector('ah'), new FakeConnector('dirk')] });

type Api = ReturnType<typeof createTestApp>;
const setup = (api: Api, body: Record<string, unknown> = {}) =>
  api.app.request('/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: CODE, household: 'Thuis', name: 'Nik', password: PASSWORD, stores: [], ...body }),
  });

describe('the setup code', () => {
  it('is 128 bits, shown in groups, and different at every start', () => {
    const code = newSetupCode();
    expect(code).toMatch(/^([0-9A-Z]{1,4}-)+[0-9A-Z]{1,4}$/);
    expect(code.replaceAll('-', '')).toHaveLength(26);
    expect(newSetupCode()).not.toBe(code);
  });

  it('is written to the log at a start while no Owner exists, and not once one does', async () => {
    const db = openDatabase(':memory:');
    const lines: string[] = [];
    const code = announceSetupCode(db, (line) => lines.push(line));
    expect(code).toBeDefined();
    expect(lines.join('\n')).toContain(code);

    const api = createTestApp({ db, setupCode: code });
    expect((await setup(api, { code })).status).toBe(201);
    const later: string[] = [];
    expect(announceSetupCode(db, (line) => later.push(line))).toBeUndefined();
    expect(later).toEqual([]);
  });
});

describe('the setup page on a fresh install', () => {
  it('asks for the code, names no Household, offers every Store unticked and asks no Store anything', async () => {
    const ah = new FakeConnector('ah');
    const api = createTestApp({ setupCode: CODE, stores: { allowed: [], chosen: [] }, connectors: [ah] });
    const res = await api.get('/api/setup');

    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('fresh');
    expect(res.body.household).toBeUndefined();
    expect(res.body.stores.map((s: { code: string; ticked: boolean }) => [s.code, s.ticked])).toEqual([
      ['ah', false], ['jumbo', false], ['dirk', false], ['vomar', false],
    ]);
    expect(res.body.installerText).toBe(
      "This app reads prices from the Stores' own websites and app services. No Store has approved it, and any of them may block it or change its service at any time.",
    );
    expect(res.body.installerTextLink).toMatch(/^https:\/\/github\.com\//);
    expect(ah.searches).toEqual([]);
  });

  it('refuses a wrong code and makes nothing', async () => {
    const api = freshInstall();
    const res = await setup(api, { code: '0000-0000-0000-0000-0000-0000-00' });

    expect(res.status).toBe(403);
    expect((await api.get('/api/setup')).body.mode).toBe('fresh');
  });

  it('accepts the code however it is typed', async () => {
    const res = await setup(freshInstall(), { code: ' 0123 4567 89ab cdef ghjk mnpq rs ' });
    expect(res.status).toBe(201);
  });

  it('makes the Household and the Owner, allows and chooses the ticked Stores, and signs the Owner in', async () => {
    const api = freshInstall();
    const res = await setup(api, { stores: ['ah', 'dirk'] });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ household: 'Thuis', name: 'Nik' });
    const member = api.deps.db.prepare('SELECT m.name, m.is_owner, h.name AS household, m.password_hash FROM members m JOIN households h ON h.id = m.household_id').get()!;
    expect(member).toMatchObject({ name: 'Nik', is_owner: 1, household: 'Thuis' });
    expect(await verifyPassword(PASSWORD, String(member.password_hash))).toBe(true);
    expect(await verifyPassword('another password!', String(member.password_hash))).toBe(false);
    const stores = (await api.get('/api/settings/stores')).body;
    expect(stores.stores.filter((s: { allowed: boolean; used: boolean }) => s.allowed && s.used).map((s: { code: string }) => s.code)).toEqual(['ah', 'dirk']);
    expect(stores.stores.filter((s: { allowed: boolean }) => !s.allowed).map((s: { code: string }) => s.code)).toEqual(['jumbo', 'vomar']);
  });

  it('signs in with a cookie holding a token whose hash is the sign-in row', async () => {
    const api = freshInstall();
    const res = await setup(api);
    const cookie = res.headers.get('set-cookie')!;

    expect(cookie).toMatch(/^nlsa_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(`Max-Age=${400 * 24 * 60 * 60}`);
    expect(cookie).not.toContain('Secure');
    const token = /nlsa_session=([^;]+)/.exec(cookie)![1]!;
    const rows = api.deps.db.prepare('SELECT token_hash, created_at FROM sign_ins').all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toContain(token);
    expect(rows[0]!.token_hash).toHaveLength(64);
    expect(rows[0]!.created_at).toBe('2026-12-08T09:00:00.000Z');
  });

  it('marks the cookie Secure only when the request came over HTTPS', async () => {
    const api = freshInstall();
    const res = await api.app.request('https://shop.example/api/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: CODE, household: 'Thuis', name: 'Nik', password: PASSWORD, stores: [] }),
    });
    expect(res.headers.get('set-cookie')).toContain('Secure');
  });

  it('is gone once an Owner exists', async () => {
    const api = freshInstall();
    await setup(api);

    expect((await api.get('/api/setup')).status).toBe(404);
    expect((await setup(api, { name: 'Other' })).status).toBe(404);
  });

  it.each([
    ['a password of 14 characters', { password: 'a'.repeat(14) }],
    ['a password of 257 characters', { password: 'a'.repeat(257) }],
    ['no name', { name: '  ' }],
    ['no Household name', { household: '' }],
    ['an unknown Store', { stores: ['lidl'] }],
  ])('refuses %s and makes nothing', async (_name, body) => {
    const api = freshInstall();

    expect((await setup(api, body)).status).toBe(400);
    expect(api.deps.db.prepare('SELECT COUNT(*) AS n FROM members').get()).toEqual({ n: 0 });
    expect((await api.get('/api/setup')).status).toBe(200);
  });

  it('takes passwords of 15 and 256 characters', async () => {
    expect((await setup(freshInstall(), { password: 'a'.repeat(15) })).status).toBe(201);
    expect((await setup(freshInstall(), { password: 'ä'.repeat(256) })).status).toBe(201);
  });
});

describe('the setup page on an upgrade', () => {
  async function upgraded() {
    const api = createTestApp({
      setupCode: CODE,
      signedIn: true,
      connectors: [new FakeConnector('ah'), new FakeConnector('dirk')],
      listings: [aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }), aListing({ store: 'dirk', name: 'Campina Halfvolle melk', priceCents: 139, sizeText: '1 l' })],
    });
    await api.refreshCatalogue();
    const [found] = (await api.get('/api/search?q=melk')).body.results as Array<{ id: number }>;
    await api.post('/api/list/items', { listingId: found!.id });
    // The database as it was before anyone signed in: the List is there, no Member is.
    api.deps.db.exec('DELETE FROM members');
    return api;
  }

  it('names the existing Household and shows the Stores it uses ticked', async () => {
    const res = await (await upgraded()).get('/api/setup');

    expect(res.body.mode).toBe('upgrade');
    expect(res.body.household).toBe('Our household');
    expect(res.body.stores.map((s: { code: string; ticked: boolean }) => [s.code, s.ticked])).toEqual([
      ['ah', true], ['jumbo', false], ['dirk', true], ['vomar', false],
    ]);
  });

  it('makes the Owner of the existing Household, keeps its List, and drops the Stores that were unticked', async () => {
    const api = await upgraded();
    const res = await setup(api, { household: 'Our household', stores: ['ah'] });

    expect(res.status).toBe(201);
    expect(api.deps.db.prepare('SELECT COUNT(*) AS n FROM households').get()).toEqual({ n: 1 });
    expect(api.deps.db.prepare('SELECT household_id FROM members').get()).toEqual({ household_id: 1 });
    expect((await api.get('/api/list')).body.items).toHaveLength(1);
    const stores = (await api.get('/api/settings/stores')).body.stores as Array<{ code: string; allowed: boolean; used: boolean }>;
    expect(stores.filter((s) => s.used).map((s) => s.code)).toEqual(['ah']);
    expect(stores.filter((s) => s.allowed).map((s) => s.code)).toEqual(['ah']);
  });
});
