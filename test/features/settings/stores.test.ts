import { describe, expect, it } from 'vitest';
import type { StoreCode } from '../../../src/stores.ts';
import { FakeConnector } from '../../support/fake-price-source.ts';
import { refreshableStores } from '../../../src/features/catalogue/catalogue-refresh.ts';
import { refreshesDue } from '../../../src/scheduler/weekly-refresh.ts';
import type { Timetable } from '../../../src/scheduler/timetable.ts';
import { createTestApp } from '../../support/test-app.ts';

const none: { allowed: StoreCode[]; chosen: StoreCode[] } = { allowed: [], chosen: [] };
const connectors = () => [new FakeConnector('ah'), new FakeConnector('dirk')];

describe('Settings: the allowed Stores and "Stores we use"', () => {
  it('start empty on a fresh install', async () => {
    const api = createTestApp({ connectors: connectors(), stores: none });
    expect((await api.get('/api/settings/stores')).body).toEqual({
      stores: [
        { code: 'ah', name: 'AH', allowed: false, used: false },
        { code: 'jumbo', name: 'Jumbo', allowed: false, used: false },
        { code: 'dirk', name: 'Dirk', allowed: false, used: false },
        { code: 'vomar', name: 'Vomar', allowed: false, used: false },
      ],
      notices: [],
    });
  });

  it('keep what is allowed and what the Household uses', async () => {
    const api = createTestApp({ connectors: connectors(), stores: none });
    const res = await api.patch('/api/settings/stores', { allowed: ['ah', 'dirk'], used: ['dirk'] });
    expect(res.status).toBe(200);
    expect(res.body.stores.map((s: { code: string; allowed: boolean; used: boolean }) => [s.code, s.allowed, s.used])).toEqual([
      ['ah', true, false],
      ['jumbo', false, false],
      ['dirk', true, true],
      ['vomar', false, false],
    ]);
  });

  it.each([
    ['a Store not allowed', { allowed: ['ah'], used: ['dirk'] }],
    ['an unknown Store', { allowed: ['lidl'] }],
    ['a list of the wrong kind', { used: 'ah' }],
    ['nothing', {}],
  ])('reject using %s and change nothing', async (_, change) => {
    const api = createTestApp({ connectors: connectors(), stores: none });
    expect((await api.patch('/api/settings/stores', change)).status).toBe(400);
    const stores = (await api.get('/api/settings/stores')).body.stores as Array<{ allowed: boolean }>;
    expect(stores.some((s) => s.allowed)).toBe(false);
  });
});

describe('Which Stores are asked', () => {
  it('none on a fresh install: no Connector is asked by the Offer fetch or the health check', async () => {
    const [ah, dirk] = connectors();
    const api = createTestApp({ connectors: [ah!, dirk!], stores: none });
    expect((await api.fetchOffers()).body.connectors).toEqual([]);
    expect((await api.checkHealth()).body.connectors).toEqual([]);
  });

  it('an allowed Store no Household chooses is not asked', async () => {
    const api = createTestApp({ connectors: connectors(), stores: { allowed: ['ah', 'dirk'], chosen: ['dirk'] } });
    expect((await api.checkHealth()).body.connectors).toEqual([{ store: 'dirk', ok: true }]);
  });

  it('a chosen Store that is not allowed is not asked', async () => {
    const api = createTestApp({ connectors: connectors(), stores: { allowed: ['ah'], chosen: ['ah', 'dirk'] } });
    expect((await api.checkHealth()).body.connectors).toEqual([{ store: 'ah', ok: true }]);
  });

  it('a Store chosen afterwards is asked from then on', async () => {
    const api = createTestApp({ connectors: connectors(), stores: none });
    await api.patch('/api/settings/stores', { allowed: ['ah'], used: ['ah'] });
    expect((await api.checkHealth()).body.connectors).toEqual([{ store: 'ah', ok: true }]);
  });
});

describe('Which Stores the weekly refresh fills', () => {
  const refreshable = (api: ReturnType<typeof createTestApp>) => refreshableStores(api.deps).map((s) => s.store);

  it('only allowed and chosen ones; an allowed Store no Household chooses is not filled', () => {
    const fetchRange = (store: 'ah' | 'dirk') => Object.assign(new FakeConnector(store), { fetchRange: async () => [] });
    const api = createTestApp({ connectors: [fetchRange('ah'), fetchRange('dirk')], stores: { allowed: ['ah', 'dirk'], chosen: ['dirk'] } });
    expect(refreshable(api)).toEqual(['dirk']);
  });

  it('a newly chosen Store with no Listings is due at once, whatever the hour', async () => {
    const connector = Object.assign(new FakeConnector('ah'), { fetchRange: async () => [] });
    const api = createTestApp({ connectors: [connector], stores: none, now: '2026-12-09T14:30:00Z' });
    expect(refreshable(api)).toEqual([]);
    await api.patch('/api/settings/stores', { allowed: ['ah'], used: ['ah'] });
    const timetable = { refreshWeekday: 5, refreshAt: '02:00', healthCheckAt: '05:00', offersAt: '06:00', updateCheckAt: '07:30' } as Timetable;
    expect(refreshesDue(refreshableStores(api.deps), {}, api.clock.now(), timetable)).toEqual(['ah']);
  });
});
