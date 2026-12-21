import { describe, expect, it } from 'vitest';
import { createMember } from '../../src/features/members/members.ts';
import { openDatabase } from '../../src/db/database.ts';
// @ts-expect-error The page's script is plain JavaScript, with no types.
import { memberItem } from '../../public/member-list.js';
import { createTestApp } from '../support/test-app.ts';
import { type FakeElement, fakeDocument } from './fake-dom.ts';

// #135 / #136: Settings' Members list. An Owner has a button that makes a reset link for a Member and
// shows it as text to select; the other buttons are the Owner's too. The page's element-building code runs
// here against the real API (the fake `fetch` is the app), with a minimal stand-in for the DOM.

async function listOf(signedInAs: 'owner' | 'member') {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const anna = createMember(db, { household: 2, name: 'Anna', passwordHash: 'x', owner: false, now: new Date() });
  const api = createTestApp({ db, householdId: signedInAs === 'owner' ? 1 : 2 });
  const said: string[] = [];
  const { members, youAreOwner } = (await api.get('/api/members')).body as { members: Array<{ id: number; name: string; owner: boolean; you: boolean }>; youAreOwner: boolean };
  const call = async (method: string, path: string, body?: unknown) => {
    const send = api[method.toLowerCase() as 'post'] as (path: string, body?: unknown) => Promise<{ status: number; body: { error: string } }>;
    const res = await send(path, body);
    if (res.status >= 400) throw new Error(res.body.error);
    return res.body;
  };
  const item = (member: { id: number; name: string; owner: boolean; you: boolean }) =>
    memberItem(fakeDocument, member, { youAreOwner, api: call, origin: 'http://nas.local:3000', reload: async () => {}, say: (text: string) => said.push(text), confirm: () => true });
  return { db, anna, members, item, said, api };
}

describe('the Members list of Settings', () => {
  it("offers an Owner a reset link for a Member, shown as text to select, and it works", async () => {
    const { db, anna, item } = await listOf('owner');
    const row = item({ id: anna, name: 'Anna', owner: false, you: false });

    await row.button('Make a reset link')!.click();

    const field = row.find((e: FakeElement) => e.tag === 'input')!;
    expect(field.readOnly).toBe(true);
    expect(field.value).toMatch(/^http:\/\/nas\.local:3000\/reset\.html#[\w-]{43}$/);
    expect(field.selected).toBe(true);
    expect(row.textContent).toContain('24 hours');
    expect(db.prepare('SELECT COUNT(*) AS n FROM password_resets WHERE member_id = ?').get(anna)).toEqual({ n: 1 });
  });

  it('offers the Owner their own reset link too, but no Remove for themselves', async () => {
    const { members, item } = await listOf('owner');
    const row = item(members[0]!);
    expect(row.button('Make a reset link')).toBeDefined();
    expect(row.button('Remove')).toBeUndefined();
  });

  it('offers a plain Member none of the Owner buttons', async () => {
    const { db, item } = await listOf('member');
    const bo = createMember(db, { household: 2, name: 'Bo', passwordHash: 'x', owner: false, now: new Date() });
    const row = item({ id: bo, name: 'Bo', owner: false, you: false });
    expect(row.button('Make a reset link')).toBeUndefined();
    expect(row.button('Make an Owner')).toBeUndefined();
    expect(row.button('Remove')).toBeDefined();
  });

  it('lets an Owner make a Member an Owner, and say so', async () => {
    const { db, anna, item, said } = await listOf('owner');
    await item({ id: anna, name: 'Anna', owner: false, you: false }).button('Make an Owner')!.click();
    expect(db.prepare('SELECT is_owner FROM members WHERE id = ?').get(anna)).toEqual({ is_owner: 1 });
    expect(said.join(' ')).toContain('Anna is an Owner now');
  });

  it('says why when the server refuses', async () => {
    const { members, item, said } = await listOf('owner');
    const row = item({ ...members[0]!, you: false }); // the last Owner, shown as someone else
    await row.button('Remove Owner right')!.click();
    expect(said.join(' ')).toMatch(/last Owner/);
  });
});
