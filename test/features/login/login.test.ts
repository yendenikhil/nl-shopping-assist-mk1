import { describe, expect, it } from 'vitest';
import { hashPassword } from '../../../src/features/members/passwords.ts';
import { createMember } from '../../../src/features/members/members.ts';
import { openDatabase } from '../../../src/db/database.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0012 and ADR-0013 (#132): login is always on. Every /api route but a few answers 401 without
// a sign-in, and the Household a request works on is the signed-in Member's.

const PASSWORD = 'correct horse battery';

/** An Installation with Members, and a browser that is not signed in. */
async function installation() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const passwordHash = await hashPassword(PASSWORD);
  const now = new Date('2026-12-08T09:00:00Z');
  createMember(db, { household: 1, name: 'Nik', passwordHash, owner: true, now });
  createMember(db, { household: 2, name: 'Anna', passwordHash, owner: false, now });
  return { db, api: createTestApp({ db, signedIn: false }) };
}

const login = (api: ReturnType<typeof createTestApp>, name: string, password = PASSWORD, init: RequestInit = {}) =>
  api.app.request('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
    body: JSON.stringify({ name, password }),
  });

describe('without a sign-in', () => {
  it.each([
    ['GET', '/api/list'],
    ['GET', '/api/settings'],
    ['GET', '/api/search?q=melk'],
    ['POST', '/api/list/items'],
    ['GET', '/api/about'],
    ['GET', '/api/settings/stores'],
    ['GET', '/api/nothing-here'],
  ])('%s %s answers 401', async (method, path) => {
    const { api } = await installation();
    const res = await api.app.request(path, { method });
    expect(res.status).toBe(401);
  });

  it('keeps health, setup, login and the invitation and reset routes open', async () => {
    const { api } = await installation();
    expect((await api.app.request('/api/health')).status).toBe(200);
    expect((await api.app.request('/api/setup')).status).not.toBe(401);
    expect((await login(api, 'Nik', 'wrong password at all')).status).toBe(401);
    expect((await api.app.request('/api/invitations/abc')).status).not.toBe(401);
    expect((await api.app.request('/api/resets/abc')).status).not.toBe(401);
  });

  it('shows neither the version nor the Stores', async () => {
    const { api } = await installation();
    for (const path of ['/api/health', '/api/setup', '/api/about', '/api/settings/stores']) {
      const text = await (await api.app.request(path)).text();
      expect(text).not.toMatch(/version|"ah"|jumbo|dirk|vomar/i);
    }
  });
});

describe('signing in', () => {
  it('works with a name (whatever its case) and the password, and the cookie then opens the app', async () => {
    const { api } = await installation();
    const res = await login(api, 'nIK');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: 'Nik', household: 'Our household' });
    expect((await api.get('/api/settings')).status).toBe(200);
  });

  it('refuses a wrong password and an unknown name alike', async () => {
    const { api } = await installation();
    const wrong = await login(api, 'Nik', 'not the password!!');
    const unknown = await login(api, 'Nobody', PASSWORD);

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
    expect(wrong.headers.get('set-cookie')).toBeNull();
    expect((await api.get('/api/settings')).status).toBe(401);
  });

  it('works on the Household of the Member who signed in', async () => {
    const { db, api } = await installation();
    const other = createTestApp({ db, signedIn: false });
    await login(api, 'Nik');
    await login(other, 'Anna');
    await api.patch('/api/settings', { ntfyTopic: 'nik-topic' });

    expect((await api.get('/api/settings')).body.ntfyTopic).toBe('nik-topic');
    expect((await other.get('/api/settings')).body.ntfyTopic).not.toBe('nik-topic');
  });

  it('signs out: the cookie stops working', async () => {
    const { api } = await installation();
    await login(api, 'Nik');
    expect((await api.get('/api/settings')).status).toBe(200);

    expect((await api.post('/api/logout')).status).toBe(200);
    expect((await api.get('/api/settings')).status).toBe(401);
  });
});

describe('the cookie', () => {
  it('is HttpOnly, SameSite=Lax, lasts 400 days and is not Secure over plain HTTP', async () => {
    const { api } = await installation();
    const cookie = (await login(api, 'Nik')).headers.get('set-cookie')!;

    expect(cookie).toMatch(/^nlsa_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(`Max-Age=${400 * 24 * 60 * 60}`);
    expect(cookie).not.toContain('Secure');
  });

  it('is Secure when X-Forwarded-Proto says https, and for no other proxy header', async () => {
    const { api } = await installation();
    const proxied = await login(api, 'Nik', PASSWORD, { headers: { 'x-forwarded-proto': 'https' } });
    expect(proxied.headers.get('set-cookie')).toContain('Secure');

    const others = await login(api, 'Nik', PASSWORD, { headers: { forwarded: 'proto=https', 'x-forwarded-ssl': 'on', 'x-forwarded-scheme': 'https', 'front-end-https': 'on' } });
    expect(others.headers.get('set-cookie')).not.toContain('Secure');
  });

  it('is renewed in use', async () => {
    const { api } = await installation();
    await login(api, 'Nik');
    const res = await api.app.request('/api/settings');

    expect(res.headers.get('set-cookie')).toContain(`Max-Age=${400 * 24 * 60 * 60}`);
  });

  it('ends after 180 days unused, and a sign-in used meanwhile lasts on', async () => {
    const { api } = await installation();
    await login(api, 'Nik');
    const day = 24 * 60 * 60 * 1000;

    api.clock.set(new Date(api.clock.now().getTime() + 179 * day));
    expect((await api.get('/api/settings')).status).toBe(200);
    api.clock.set(new Date(api.clock.now().getTime() + 179 * day));
    expect((await api.get('/api/settings')).status).toBe(200);
    api.clock.set(new Date(api.clock.now().getTime() + 181 * day));
    expect((await api.get('/api/settings')).status).toBe(401);
  });

  it('stops working when the Member is removed', async () => {
    const { db, api } = await installation();
    await login(api, 'Nik');
    db.prepare("DELETE FROM members WHERE name = 'Nik'").run();

    expect((await api.get('/api/settings')).status).toBe(401);
  });
});

describe('requests that change something', () => {
  const form = (headers: Record<string, string>) => ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: 'x=1',
  });

  it('are refused when they do not come from the app’s own page', async () => {
    const { api } = await installation();
    await login(api, 'Nik');

    expect((await api.app.request('/api/logout', form({ 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await api.app.request('/api/list/items', form({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }))).status).toBe(403);
  });

  it('are taken from the app’s own page', async () => {
    const { api } = await installation();
    await login(api, 'Nik');

    expect((await api.app.request('/api/logout', form({ 'sec-fetch-site': 'same-origin' }))).status).toBe(200);
  });

  it('are refused even without a sign-in when they come from elsewhere (login included)', async () => {
    const { api } = await installation();

    expect((await api.app.request('/api/login', form({ 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
  });
});

describe('no way to turn login off', () => {
  it('ignores any setting, header or network', async () => {
    const { api } = await installation();
    process.env.AUTH_DISABLED = '1';
    process.env.DISABLE_LOGIN = 'true';
    try {
      const res = await api.app.request('/api/list', {
        headers: { 'x-forwarded-for': '127.0.0.1', 'x-forwarded-user': 'Nik', 'tailscale-user-login': 'nik@example.com', host: 'localhost' },
      });
      expect(res.status).toBe(401);
    } finally {
      delete process.env.AUTH_DISABLED;
      delete process.env.DISABLE_LOGIN;
    }
  });
});
