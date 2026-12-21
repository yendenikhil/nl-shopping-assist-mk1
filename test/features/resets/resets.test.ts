import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { createMember } from '../../../src/features/members/members.ts';
import { hashPassword } from '../../../src/features/members/passwords.ts';
import { makeResetLink } from '../../../src/features/members/resets.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0012 (#136): a forgotten password is replaced through a reset link, usable once for 24 hours,
// made by an Owner, or for an Owner by a command in the container.

const OLD = 'the old password here';
const NEW = 'a brand new password!';
const HOUR = 60 * 60 * 1000;

async function installation() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const passwordHash = await hashPassword(OLD);
  const now = new Date('2026-12-08T09:00:00Z');
  const nik = createMember(db, { household: 1, name: 'Nik', passwordHash, owner: true, now });
  const anna = createMember(db, { household: 2, name: 'Anna', passwordHash, owner: false, now });
  const owner = createTestApp({ db }); // signed in as "Member of Household 1", an Owner
  const stranger = createTestApp({ db, signedIn: false });
  return { db, owner, stranger, nik, anna };
}

const login = (api: ReturnType<typeof createTestApp>, name: string, password: string) => api.post('/api/login', { name, password });
const tokenOf = (link: { path: string }) => link.path.split('#')[1]!;

describe('an Owner makes a reset link', () => {
  it('for any Member, as a token with a path, valid for 24 hours', async () => {
    const { owner, anna } = await installation();
    const res = await owner.post(`/api/members/${anna}/reset`);

    expect(res.status).toBe(201);
    expect(res.body.path).toMatch(/^\/reset\.html#[\w-]{43}$/); // 256 bits
    expect(res.body.expiresAt).toBe('2026-12-09T09:00:00.000Z');
  });

  it('but a Member who is not an Owner cannot', async () => {
    const { db, nik } = await installation();
    const anna = createTestApp({ db, householdId: 2 });
    const res = await anna.post(`/api/members/${nik}/reset`);
    expect(res.status).toBe(403);
  });

  it('and a stranger cannot', async () => {
    const { stranger, anna } = await installation();
    expect((await stranger.post(`/api/members/${anna}/reset`)).status).toBe(401);
  });

  it('answers 404 for a Member that does not exist', async () => {
    const { owner } = await installation();
    expect((await owner.post('/api/members/999/reset')).status).toBe(404);
  });

  it('keeps only a hash of the token', async () => {
    const { db, owner, anna } = await installation();
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);
    const stored = JSON.stringify(db.prepare('SELECT * FROM password_resets').all());
    expect(stored).not.toContain(token);
  });
});

describe('using the link', () => {
  it('shows whose password it replaces', async () => {
    const { owner, stranger, anna } = await installation();
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);
    const res = await stranger.get(`/api/resets/${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ name: 'Anna' });
  });

  it('sets a new password, and the old one stops working', async () => {
    const { owner, stranger, anna } = await installation();
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);

    expect((await stranger.post(`/api/resets/${token}`, { password: NEW })).status).toBe(200);
    expect((await login(stranger, 'Anna', OLD)).status).toBe(401);
    expect((await login(stranger, 'Anna', NEW)).status).toBe(200);
  });

  it("ends the Member's other sign-ins", async () => {
    const { db, owner, anna } = await installation();
    const annaPhone = createTestApp({ db, signedIn: false });
    await login(annaPhone, 'Anna', OLD);
    expect((await annaPhone.get('/api/settings')).status).toBe(200);
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);

    const fresh = createTestApp({ db, signedIn: false });
    await fresh.post(`/api/resets/${token}`, { password: NEW });

    expect((await annaPhone.get('/api/settings')).status).toBe(401);
  });

  it('works once only', async () => {
    const { owner, stranger, anna } = await installation();
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);
    await stranger.post(`/api/resets/${token}`, { password: NEW });

    expect((await stranger.post(`/api/resets/${token}`, { password: 'another good password' })).status).toBe(404);
    expect((await stranger.get(`/api/resets/${token}`)).status).toBe(404);
  });

  it('stops working after 24 hours', async () => {
    const { owner, stranger, anna } = await installation();
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);
    owner.clock.set(new Date(owner.clock.now().getTime() + 24 * HOUR + 1));
    stranger.clock.set(owner.clock.now());

    expect((await stranger.post(`/api/resets/${token}`, { password: NEW })).status).toBe(404);
    expect((await login(stranger, 'Anna', OLD)).status).toBe(200);
  });

  it('refuses a password that is too short, and the link stays usable', async () => {
    const { owner, stranger, anna } = await installation();
    const token = tokenOf((await owner.post(`/api/members/${anna}/reset`)).body);

    expect((await stranger.post(`/api/resets/${token}`, { password: 'short' })).status).toBe(400);
    expect((await stranger.post(`/api/resets/${token}`, { password: NEW })).status).toBe(200);
  });

  it('does not work with a token nobody made', async () => {
    const { stranger } = await installation();
    expect((await stranger.post('/api/resets/nonsense', { password: NEW })).status).toBe(404);
  });
});

describe('the command in the container', () => {
  it('makes a link for an Owner too, found by name whatever its case', async () => {
    const { db, stranger } = await installation();
    const link = makeResetLink(db, 'nik', stranger.clock.now());
    expect(link).toBeDefined();

    const res = await stranger.post(`/api/resets/${tokenOf(link!)}`, { password: NEW });
    expect(res.status).toBe(200);
    expect((await login(stranger, 'Nik', NEW)).status).toBe(200);
  });

  it('finds no link for an unknown name', async () => {
    const { db, stranger } = await installation();
    expect(makeResetLink(db, 'Nobody', stranger.clock.now())).toBeUndefined();
  });
});
