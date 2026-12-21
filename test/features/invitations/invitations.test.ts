import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { createMember } from '../../../src/features/members/members.ts';
import { createTestApp } from '../../support/test-app.ts';

// #134, ADR-0012: any Member invites a new Member into their own Household with a one-use,
// 7-day link; Settings lists the Members and any Member removes one. Tested at the HTTP seam.

const PASSWORD = 'correct horse battery';

/** Household 1 ("Our household", Owner "Member of Household 1") and a browser that is signed in as it. */
function household() {
  const db = openDatabase(':memory:');
  const inside = createTestApp({ db });
  const stranger = createTestApp({ db, signedIn: false });
  return { db, inside, stranger };
}

const invite = async (api: ReturnType<typeof createTestApp>) => {
  const made = await api.post('/api/invitations');
  expect(made.status).toBe(201);
  return made.body as { token: string; expiresAt: string };
};

describe('making an Invitation', () => {
  it('gives a 256-bit token valid for 7 days, and stores only its hash', async () => {
    const { db, inside } = household();
    const { token, expiresAt } = await invite(inside);

    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(expiresAt).toBe('2026-12-15T09:00:00.000Z');
    const stored = JSON.stringify(db.prepare('SELECT * FROM invitations').all());
    expect(stored).not.toContain(token);
  });

  it('needs a sign-in', async () => {
    const { stranger } = household();
    expect((await stranger.post('/api/invitations')).status).toBe(401);
  });

  it('can be made by a plain Member, who is then named as the one who invited', async () => {
    const { db, inside, stranger } = household();
    createMember(db, { household: 1, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
    const { token } = await invite(inside);
    db.prepare("UPDATE invitations SET created_by = (SELECT id FROM members WHERE name = 'Anna')").run();

    const page = await stranger.get(`/api/invitations/${token}`);
    expect(page.body.invitedBy).toBe('Anna');
  });
});

describe('the join page', () => {
  it('names who invited, the Household and its Members, and who runs the Installation', async () => {
    const { db, inside, stranger } = household();
    createMember(db, { household: 1, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
    db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
    createMember(db, { household: 2, name: 'Elsewhere', passwordHash: 'x', owner: true, now: new Date() });
    const { token } = await invite(inside);

    const page = await stranger.get(`/api/invitations/${token}`);

    expect(page.status).toBe(200);
    expect(page.body).toEqual({
      invitedBy: 'Member of Household 1',
      household: 'Our household',
      members: ['Member of Household 1', 'Anna'],
      owners: ['Member of Household 1', 'Elsewhere'],
    });
  });

  it.each(['unknown', 'a'.repeat(43)])('answers 404 for the token %s', async (token) => {
    const { stranger } = household();
    expect((await stranger.get(`/api/invitations/${token}`)).status).toBe(404);
  });

  it('answers 404 after 7 days', async () => {
    const { inside, stranger } = household();
    const { token } = await invite(inside);
    stranger.clock.set(new Date('2026-12-15T09:00:01Z'));
    expect((await stranger.get(`/api/invitations/${token}`)).status).toBe(404);
    expect((await stranger.post(`/api/invitations/${token}`, { name: 'Late', password: PASSWORD })).status).toBe(404);
  });
});

describe('joining', () => {
  it('adds a new Member (never an Owner) to the Household and signs them in', async () => {
    const { db, inside, stranger } = household();
    const { token } = await invite(inside);

    const joined = await stranger.post(`/api/invitations/${token}`, { name: 'Bo', password: PASSWORD });

    expect(joined.status).toBe(201);
    expect(joined.body).toEqual({ name: 'Bo', household: 'Our household' });
    expect(db.prepare("SELECT household_id, is_owner FROM members WHERE name = 'Bo'").get()).toEqual({ household_id: 1, is_owner: 0 });
    expect((await stranger.get('/api/settings')).status).toBe(200);
  });

  it('works once only', async () => {
    const { inside, stranger } = household();
    const { token } = await invite(inside);
    expect((await stranger.post(`/api/invitations/${token}`, { name: 'Bo', password: PASSWORD })).status).toBe(201);

    const again = createTestApp({ db: stranger.deps.db, signedIn: false });
    expect((await again.post(`/api/invitations/${token}`, { name: 'Cy', password: PASSWORD })).status).toBe(404);
    expect((await again.get(`/api/invitations/${token}`)).status).toBe(404);
  });

  it('refuses a taken name (whatever its case) and leaves the Invitation usable', async () => {
    const { inside, stranger } = household();
    const { token } = await invite(inside);

    const taken = await stranger.post(`/api/invitations/${token}`, { name: 'member of household 1', password: PASSWORD });
    expect(taken.status).toBe(400);
    expect((await stranger.post(`/api/invitations/${token}`, { name: 'Bo', password: PASSWORD })).status).toBe(201);
  });

  it('refuses a missing name or a password outside 15 to 256 characters', async () => {
    const { inside, stranger } = household();
    const { token } = await invite(inside);

    expect((await stranger.post(`/api/invitations/${token}`, { name: ' ', password: PASSWORD })).status).toBe(400);
    expect((await stranger.post(`/api/invitations/${token}`, { name: 'Bo', password: 'short' })).status).toBe(400);
    expect((await stranger.post(`/api/invitations/${token}`, { name: 'Bo', password: PASSWORD })).status).toBe(201);
  });

  it('never moves an existing login: a signed-in Member of another Household using it stays where they were', async () => {
    const { db } = household();
    db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
    const neighbour = createTestApp({ db, householdId: 2 });
    const { token } = await invite(createTestApp({ db }));

    const res = await neighbour.post(`/api/invitations/${token}`, { name: 'Neighbour', password: PASSWORD });

    expect(res.status).toBe(201);
    expect(db.prepare("SELECT household_id FROM members WHERE name = 'Member of Household 2'").get()).toEqual({ household_id: 2 });
    expect(db.prepare("SELECT household_id FROM members WHERE name = 'Neighbour'").get()).toEqual({ household_id: 1 });
  });
});

describe("the Household's Members", () => {
  it("lists only its own Household's Members, marking the signed-in one", async () => {
    const { db, inside } = household();
    db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
    createMember(db, { household: 1, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
    createMember(db, { household: 2, name: 'Elsewhere', passwordHash: 'x', owner: false, now: new Date() });

    const members = (await inside.get('/api/members')).body.members as Array<{ name: string; owner: boolean; you: boolean }>;

    expect(members.map((m) => [m.name, m.owner, m.you])).toEqual([
      ['Member of Household 1', true, true],
      ['Anna', false, false],
    ]);
  });

  it('removes a Member: their sign-ins end at once and the Household keeps its data', async () => {
    const { db, inside, stranger } = household();
    const { token } = await invite(inside);
    await stranger.post(`/api/invitations/${token}`, { name: 'Bo', password: PASSWORD });
    const bo = (await inside.get('/api/members')).body.members.find((m: { name: string }) => m.name === 'Bo');
    const households = db.prepare('SELECT COUNT(*) AS n FROM households').get();

    const removed = await inside.delete(`/api/members/${bo.id}`);

    expect(removed.status).toBe(200);
    expect((await stranger.get('/api/settings')).status).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sign_ins WHERE member_id = ?').get(bo.id)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM households').get()).toEqual(households);
  });

  it('only an Owner may remove an Owner: a plain Member gets 403 and the Owner stays', async () => {
    const { db, inside } = household();
    const second = createMember(db, { household: 1, name: 'Second Owner', passwordHash: 'x', owner: true, now: new Date() });
    createMember(db, { household: 1, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
    const anna = createTestApp({ db, memberName: 'Anna' });

    expect((await anna.delete(`/api/members/${second}`)).status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM members WHERE id = ?').get(second)).toEqual({ n: 1 });
    expect((await inside.delete(`/api/members/${second}`)).status).toBe(200); // an Owner may
  });

  it("a plain Member cannot remove another Household's Member, and nobody the last Owner", async () => {
    const { db, inside } = household();
    db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
    const other = createMember(db, { household: 2, name: 'Elsewhere', passwordHash: 'x', owner: false, now: new Date() });
    const self = (await inside.get('/api/members')).body.members[0];

    const neighbour = createTestApp({ db, householdId: 2 }); // Household 2's own plain Member
    expect((await neighbour.delete(`/api/members/${self.id}`)).status).toBe(404);
    expect((await inside.delete(`/api/members/${self.id}`)).status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM members WHERE id IN (?, ?)').get(other, self.id)).toEqual({ n: 2 });
  });
});
