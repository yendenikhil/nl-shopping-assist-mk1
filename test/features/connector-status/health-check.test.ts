import { describe, expect, it } from 'vitest';
import { FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const AH = { code: 'ah', name: 'AH' };

/** A Connector whose Store answers every request with an error. */
function brokenConnector(store: 'ah' | 'dirk', error: string): FakeConnector {
  const connector = new FakeConnector(store);
  connector.failWith = new Error(error);
  return connector;
}

describe('Daily Connector health check', () => {
  it('marks the Store of a failing Connector "Connector broken"', async () => {
    const api = createTestApp({
      now: '2026-12-09T06:00:00Z',
      connectors: [brokenConnector('ah', 'AH: HTTP 410'), new FakeConnector('dirk')],
    });

    const res = await api.post('/api/connectors/health-check');

    expect(res).toEqual({
      status: 200,
      body: {
        connectors: [
          { store: 'ah', ok: false, error: 'AH: HTTP 410' },
          { store: 'dirk', ok: true },
        ],
      },
    });
    expect((await api.get('/api/connectors')).body).toEqual({
      broken: [{ store: AH, since: '2026-12-09T06:00:00.000Z', error: 'AH: HTTP 410' }],
    });
  });

  it('clears "Connector broken" at the next successful check', async () => {
    const ah = brokenConnector('ah', 'AH: HTTP 503');
    const api = createTestApp({ connectors: [ah] });
    await api.post('/api/connectors/health-check');

    ah.failWith = undefined;
    api.clock.advanceDays(1);
    await api.post('/api/connectors/health-check');

    expect((await api.get('/api/connectors')).body).toEqual({ broken: [] });
  });

  it('still checks the other Connectors when a check throws, and marks that Store broken', async () => {
    const ah = new FakeConnector('ah');
    ah.healthCheck = async () => {
      throw new Error('Unexpected token < in JSON');
    };
    const api = createTestApp({ connectors: [ah, new FakeConnector('dirk')] });

    const res = await api.post('/api/connectors/health-check');

    expect(res.body.connectors).toEqual([
      { store: 'ah', ok: false, error: 'Unexpected token < in JSON' },
      { store: 'dirk', ok: true },
    ]);
    expect((await api.get('/api/connectors')).body.broken).toEqual([expect.objectContaining({ store: AH })]);
  });

  it('staggers the checks: each Connector waits 30 s after the one before', async () => {
    const api = createTestApp({
      now: '2026-12-09T06:00:00Z',
      connectors: [brokenConnector('ah', 'down'), brokenConnector('dirk', 'down')],
    });

    await api.post('/api/connectors/health-check');

    expect((await api.get('/api/connectors')).body.broken.map((b: { since: string }) => b.since)).toEqual([
      '2026-12-09T06:00:00.000Z',
      '2026-12-09T06:00:30.000Z',
    ]);
  });
});
