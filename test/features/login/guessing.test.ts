import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { createMember } from '../../../src/features/members/members.ts';
import { hashPassword } from '../../../src/features/members/passwords.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0012 (#133): guessing is slow, never a lockout; a Member controls their password and sign-ins.
// Seam: the HTTP API of the real app, with the injected clock.

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'another long password here';

async function installation(options: { setupCode?: string } = {}) {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  const now = new Date('2026-12-08T09:00:00Z');
  createMember(db, { household: 1, name: 'Nik', passwordHash, owner: true, now });
  createMember(db, { household: 1, name: 'Anna', passwordHash, owner: false, now });
  return createTestApp({ db, signedIn: false, ...options });
}

type Api = Awaited<ReturnType<typeof installation>>;
const login = async (api: Api, name: string, password = PASSWORD) => (await api.post('/api/login', { name, password })).status;
const minutes = (api: Api, n: number) => api.clock.set(new Date(api.clock.now().getTime() + n * 60_000));

describe('guessing a password', () => {
  it('lets 5 wrong tries answer as wrong, then allows one try a minute for that name', async () => {
    const api = await installation();
    for (let i = 0; i < 5; i++) expect(await login(api, 'Nik', 'wrong password number ' + i)).toBe(401);

    expect(await login(api, 'Nik', 'wrong password again!')).toBe(429);
    expect(await login(api, 'Nik')).toBe(429); // even the right password waits
    minutes(api, 1);
    expect(await login(api, 'Nik', 'wrong password again!')).toBe(401);
    expect(await login(api, 'Nik', 'wrong password again!')).toBe(429);
  });

  it('never locks the name: the right password works after a minute, and everything clears after quiet', async () => {
    const api = await installation();
    for (let i = 0; i < 7; i++) await login(api, 'Nik', 'wrong password number ' + i);
    minutes(api, 1);
    expect(await login(api, 'Nik')).toBe(200);
    // the success cleared the count: five more wrong tries before slowing again
    await api.post('/api/logout');
    for (let i = 0; i < 5; i++) expect(await login(api, 'Nik', 'wrong password number ' + i)).toBe(401);
    minutes(api, 15);
    for (let i = 0; i < 5; i++) expect(await login(api, 'nik', 'wrong password number ' + i)).toBe(401);
  });

  it('counts per name: another name is not slowed', async () => {
    const api = await installation();
    for (let i = 0; i < 6; i++) await login(api, 'Nik', 'wrong password number ' + i);
    expect(await login(api, 'Anna')).toBe(200);
  });

  it('answers an unknown name exactly like a known one, slowing included', async () => {
    const api = await installation();
    const answers = [];
    for (let i = 0; i < 7; i++) answers.push(await api.post('/api/login', { name: 'Nobody', password: 'wrong password number ' + i }));
    const known = [];
    const other = await installation();
    for (let i = 0; i < 7; i++) known.push(await other.post('/api/login', { name: 'Nik', password: 'wrong password number ' + i }));
    expect(answers).toEqual(known);
  });

  it('pauses all sign-ins briefly over 30 failures a minute in the Installation, wrong setup codes included', async () => {
    const api = await installation({ setupCode: 'abcd-efgh' });
    // Setup is open on a fresh install only; here Members exist, so wrong codes are failures only when the page is there.
    for (let i = 0; i < 31; i++) await login(api, `Stranger ${i}`, 'wrong password number');
    expect(await login(api, 'Anna')).toBe(429);
    minutes(api, 1);
    expect(await login(api, 'Anna')).toBe(200);
  });

  it('counts wrong setup codes towards the pause', async () => {
    const db = openDatabase(':memory:');
    const api = createTestApp({ db, setupCode: 'abcd-efgh' });
    for (let i = 0; i < 31; i++) await api.post('/api/setup', { code: 'wrong-code-' + i });
    expect((await api.post('/api/setup', { code: 'abcd-efgh' })).status).toBe(429);
    minutes(api, 1);
    expect((await api.post('/api/setup', { code: 'abcd-efgh' })).status).not.toBe(429);
  });
});

/** A second browser of the same Installation: its own cookie jar over the same database. */
const anotherBrowser = (api: Api) => createTestApp({ db: api.deps.db, signedIn: false });

describe('changing a password', () => {
  it('needs the current password, ends the other sign-ins but not this one, and the new password works', async () => {
    const phone = await installation();
    const laptop = anotherBrowser(phone);
    await login(phone, 'Nik');
    await login(laptop, 'Nik');

    expect((await phone.post('/api/password', { current: 'not my password at all', password: NEW_PASSWORD })).status).toBe(403);
    expect((await phone.post('/api/password', { current: PASSWORD, password: 'short' })).status).toBe(400);
    expect((await laptop.get('/api/settings')).status).toBe(200);

    expect((await phone.post('/api/password', { current: PASSWORD, password: NEW_PASSWORD })).status).toBe(200);

    expect((await phone.get('/api/settings')).status).toBe(200);
    expect((await laptop.get('/api/settings')).status).toBe(401);
    expect(await login(laptop, 'Nik')).toBe(401);
    expect(await login(laptop, 'Nik', NEW_PASSWORD)).toBe(200);
  });

  it('answers 401 without a sign-in', async () => {
    const api = await installation();
    expect((await api.post('/api/password', { current: PASSWORD, password: NEW_PASSWORD })).status).toBe(401);
  });

  it('is slowed like any guessing of the current password', async () => {
    const api = await installation();
    await login(api, 'Nik');
    for (let i = 0; i < 5; i++) await api.post('/api/password', { current: 'wrong password number ' + i, password: NEW_PASSWORD });
    expect((await api.post('/api/password', { current: PASSWORD, password: NEW_PASSWORD })).status).toBe(429);
  });
});

describe('signing out everywhere', () => {
  it('ends all of the Member\'s sign-ins and no one else\'s', async () => {
    const phone = await installation();
    const laptop = anotherBrowser(phone);
    const annas = anotherBrowser(phone);
    await login(phone, 'Nik');
    await login(laptop, 'Nik');
    await login(annas, 'Anna');

    expect((await phone.post('/api/sign-out-everywhere')).status).toBe(200);

    expect((await phone.get('/api/settings')).status).toBe(401);
    expect((await laptop.get('/api/settings')).status).toBe(401);
    expect((await annas.get('/api/settings')).status).toBe(200);
  });
});
