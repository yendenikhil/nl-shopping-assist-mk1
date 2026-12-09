import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../support/test-app.ts';

describe('Home branch setting', () => {
  it('starts with no Home branch for any Store', async () => {
    const api = createTestApp();
    expect((await api.get('/api/settings')).body.homeBranches).toEqual({});
  });

  it('keeps one Home branch per Store, leaving other settings as they were', async () => {
    const api = createTestApp();

    const res = await api.patch('/api/settings', {
      homeBranches: { dirk: '3026 Amsterdam Sierplein', ah: '  Jan Evertsenstraat ' },
    });

    expect(res.status).toBe(200);
    expect((await api.get('/api/settings')).body).toMatchObject({
      homeBranches: { dirk: '3026 Amsterdam Sierplein', ah: 'Jan Evertsenstraat' },
      storeCap: 3,
    });
  });

  it('clears a Home branch left blank', async () => {
    const api = createTestApp();
    await api.patch('/api/settings', { homeBranches: { dirk: '3026', ah: '1000' } });

    await api.patch('/api/settings', { homeBranches: { dirk: '3026', ah: '' } });

    expect((await api.get('/api/settings')).body.homeBranches).toEqual({ dirk: '3026' });
  });

  it.each([
    ['an unknown Store', { plus: '12' }],
    ['a number instead of text', { dirk: 3026 }],
    ['a list', ['3026']],
    ['a very long text', { dirk: 'x'.repeat(101) }],
  ])('rejects %s and changes nothing', async (_, homeBranches) => {
    const api = createTestApp();

    const res = await api.patch('/api/settings', { homeBranches });

    expect(res.status).toBe(400);
    expect((await api.get('/api/settings')).body.homeBranches).toEqual({});
  });
});
