import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../support/test-app.ts';

describe('Settings', () => {
  it('start at a €0.50 move threshold and a 3-Store cap', async () => {
    const api = createTestApp();

    const res = await api.get('/api/settings');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ moveThresholdCents: 50, storeCap: 3, homeBranches: {}, ntfyServerUrl: 'https://ntfy.sh', ntfyTopic: '' });
  });

  it('keep a changed value, leaving the others as they were', async () => {
    const api = createTestApp();

    const saved = await api.patch('/api/settings', { moveThresholdCents: 75 });
    expect(saved).toEqual({ status: 200, body: { moveThresholdCents: 75, storeCap: 3, homeBranches: {}, ntfyServerUrl: 'https://ntfy.sh', ntfyTopic: '' } });

    await api.patch('/api/settings', { storeCap: 4 });
    expect((await api.get('/api/settings')).body).toEqual({ moveThresholdCents: 75, storeCap: 4, homeBranches: {}, ntfyServerUrl: 'https://ntfy.sh', ntfyTopic: '' });
  });

  it.each([
    ['a negative move threshold', { moveThresholdCents: -1 }],
    ['a move threshold in euros', { moveThresholdCents: 0.5 }],
    ['a Store cap of 0', { storeCap: 0 }],
    ['a Store cap above the number of Stores', { storeCap: 6 }],
    ['a Store cap as text', { storeCap: '2' }],
    ['an unknown setting', { favouriteStore: 'ah' }],
  ])('reject %s and change nothing', async (_, change) => {
    const api = createTestApp();

    const res = await api.patch('/api/settings', { moveThresholdCents: 10, ...change });

    expect(res.status).toBe(400);
    expect((await api.get('/api/settings')).body).toEqual({ moveThresholdCents: 50, storeCap: 3, homeBranches: {}, ntfyServerUrl: 'https://ntfy.sh', ntfyTopic: '' });
  });

  it('reject a change with nothing in it', async () => {
    const api = createTestApp();
    expect((await api.patch('/api/settings', {})).status).toBe(400);
  });
});
