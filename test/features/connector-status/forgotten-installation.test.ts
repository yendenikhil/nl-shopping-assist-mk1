// A forgotten Installation stops its weekly refresh (ADR-0010); the daily jobs go on.
import { describe, expect, it } from 'vitest';
import { weeklyRefreshPaused } from '../../../src/features/connector-status/last-opened.ts';
import { createTestApp } from '../../support/test-app.ts';

describe('A forgotten Installation', () => {
  it('pauses the weekly refresh when nobody has opened the app for 4 weeks, until someone does', async () => {
    const api = createTestApp({ now: '2026-12-08T09:00:00Z' });
    expect((await api.post('/api/opened')).status).toBe(204);

    api.clock.advanceDays(27);
    expect(weeklyRefreshPaused(api.deps)).toBe(false);

    api.clock.advanceDays(2);
    expect(weeklyRefreshPaused(api.deps)).toBe(true);

    await api.post('/api/opened');
    expect(weeklyRefreshPaused(api.deps)).toBe(false);
  });

  it('keeps the Offer fetch and the health check going', async () => {
    const api = createTestApp({ now: '2026-12-08T09:00:00Z' });
    await api.post('/api/opened');
    api.clock.advanceDays(60);

    expect((await api.fetchOffers()).status).toBe(200);
    expect((await api.checkHealth()).status).toBe(200);
  });
});
