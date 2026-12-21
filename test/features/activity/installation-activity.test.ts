import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { recordByHand } from '../../../src/features/activity/installation-activity.ts';
import { createMember } from '../../../src/features/members/members.ts';
import { makeResetLink } from '../../../src/features/members/resets.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0016 (#146): the Installation activity records what Owners do to the Installation as a whole.
// Only Owners see it, on a page of its own, and nothing in it can be undone. Seams: the HTTP API for
// what Owners do on the web, and the functions the commands call for what is done by hand.

const NIK = 'Member of Household 1';
const PASSWORD = 'correct horse battery';
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const boter = aListing({ store: 'dirk', name: 'Campina Botergoud', priceCents: 355, sizeText: '250 g' });

async function installation() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const owner = createTestApp({ db, listings: [melk, boter] });
  await owner.refreshCatalogue();
  const anna = createMember(db, { household: 2, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
  const member = createTestApp({ db, householdId: 2 });
  const stranger = createTestApp({ db, signedIn: false });
  return { db, owner, member, stranger, anna };
}

type Api = ReturnType<typeof createTestApp>;
const texts = async (api: Api) => ((await api.get('/api/installation-activity')).body.entries as Array<{ text: string }>).map((e) => e.text);

describe('who sees it', () => {
  it('only an Owner; a Member of a Household gets 403, a stranger 401', async () => {
    const { owner, member, stranger } = await installation();
    expect((await owner.get('/api/installation-activity')).status).toBe(200);
    expect((await member.get('/api/installation-activity')).status).toBe(403);
    expect((await stranger.get('/api/installation-activity')).status).toBe(401);
  });

  it('shows nothing of it in a Household’s own Activity, and offers no undo', async () => {
    const { owner } = await installation();
    await owner.patch('/api/settings/stores', { allowed: ['ah'], used: ['ah'] });
    expect(((await owner.get('/api/activity')).body.entries as Array<{ text: string }>).map((e) => e.text).join('|')).not.toMatch(/allowed/i);
    const entry = (await owner.get('/api/installation-activity')).body.entries[0];
    expect(entry).not.toHaveProperty('canUndo');
    expect((await owner.app.request(`/api/installation-activity/${entry.id}/undo`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(404);
  });
});

describe('what Owners do on the web', () => {
  it('allowing a Store and no longer allowing it', async () => {
    const { owner } = await installation();
    await owner.patch('/api/settings/stores', { allowed: ['ah'], used: ['ah'] });
    expect((await texts(owner))[0]).toBe(`${NIK} no longer allowed Dirk`);
    await owner.patch('/api/settings/stores', { allowed: ['ah', 'dirk'] });
    expect((await texts(owner))[0]).toBe(`${NIK} allowed Dirk`);
  });

  it('a Household choosing its own Stores, or an unchanged allowed list, writes nothing', async () => {
    const { owner } = await installation();
    await owner.patch('/api/settings/stores', { used: ['ah'] });
    await owner.patch('/api/settings/stores', { allowed: ['ah', 'dirk'] });
    expect(await texts(owner)).toEqual([]);
  });

  it('creating a Household through an Invitation adds the Household and its first Member', async () => {
    const { owner, stranger } = await installation();
    const { token } = (await owner.post('/api/households')).body as { token: string };
    await stranger.post(`/api/invitations/${token}`, { household: 'The Bakers', name: 'Bo', password: PASSWORD, stores: ['ah'] });
    expect(await texts(owner)).toEqual(['Bo joined the Household The Bakers', 'Bo created the Household The Bakers']);
  });

  it('a Member joining an existing Household, and being removed', async () => {
    const { owner, stranger, db } = await installation();
    const { token } = (await owner.post('/api/invitations')).body as { token: string };
    await stranger.post(`/api/invitations/${token}`, { name: 'Cy', password: PASSWORD });
    const cy = Number(db.prepare("SELECT id FROM members WHERE name = 'Cy'").get()!.id);
    await owner.delete(`/api/members/${cy}`);
    expect(await texts(owner)).toEqual([`${NIK} removed Cy from the Household Our household`, 'Cy (removed) joined the Household Our household']);
  });

  it('deleting a Household, which stays on the record after its own Activity is gone', async () => {
    const { owner } = await installation();
    await owner.delete('/api/households/2');
    expect(await texts(owner)).toEqual([`${NIK} deleted the Household The neighbours`]);
  });

  it('a refused deletion writes nothing', async () => {
    const { owner } = await installation();
    await owner.delete('/api/households/1');
    await owner.delete('/api/households/99');
    expect(await texts(owner)).toEqual([]);
  });

  it('making a Member an Owner, taking the right away, and making a reset link', async () => {
    const { owner, anna } = await installation();
    await owner.put(`/api/members/${anna}/owner`, { owner: true });
    await owner.put(`/api/members/${anna}/owner`, { owner: false });
    await owner.post(`/api/members/${anna}/reset`);
    expect(await texts(owner)).toEqual([`${NIK} made a reset link for Anna`, `${NIK} took the Owner right from Anna`, `${NIK} made Anna an Owner`]);
  });

  it('names a removed Member as removed, and a renamed one by the new name', async () => {
    const { owner, db } = await installation();
    const nik = createMember(db, { household: 1, name: 'Eve', passwordHash: 'x', owner: true, now: new Date() });
    const eve = createTestApp({ db, memberName: 'Eve' });
    await eve.post(`/api/members/${nik}/reset`);
    db.prepare('UPDATE members SET name = ? WHERE id = ?').run('Evelyn', nik);
    expect((await texts(owner))[0]).toBe('Evelyn made a reset link for Eve');
    await owner.delete(`/api/members/${nik}`);
    expect((await texts(owner))[0]).toBe(`${NIK} removed Evelyn from the Household Our household`);
    expect((await texts(owner))).toContain('Eve (removed) made a reset link for Eve');
  });
});

describe('what is started by hand with the commands', () => {
  it('a reset link for a Member, an Offer fetch and a health check name the command line', async () => {
    const { owner, db } = await installation();
    const now = new Date('2026-12-08T09:00:00Z');
    makeResetLink(db, NIK, now);
    recordByHand({ db, clock: { now: () => now } }, 'offers_fetched', 'started an Offer fetch', {});
    recordByHand({ db, clock: { now: () => now } }, 'health_checked', 'started a health check', {});
    expect(await texts(owner)).toEqual(['The command line started a health check', 'The command line started an Offer fetch', `The command line made a reset link for ${NIK}`]);
  });

  it('a Catalogue refresh by hand', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah').serveRange([melk])] });
    recordByHand(api.deps, 'catalogue_refreshed', 'started a Catalogue refresh of AH', {});
    expect(await texts(api)).toEqual(['The command line started a Catalogue refresh of AH']);
  });

  it('is not written for a run the scheduler started', async () => {
    const api = createTestApp();
    recordByHand(api.deps, 'offers_fetched', 'started an Offer fetch', { SCHEDULED_RUN: '1' });
    expect(await texts(api)).toEqual([]);
  });
});

describe('the page', () => {
  it('is served and linked for Owners from More', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('public/installation-activity.html', 'utf8')).toContain('/installation-activity.js');
    expect(readFileSync('public/more.html', 'utf8')).toContain('installation-activity.html');
  });
});
