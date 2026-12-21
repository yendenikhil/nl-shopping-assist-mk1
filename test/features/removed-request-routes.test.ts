import { describe, expect, it } from 'vitest';
import { createTestApp } from '../support/test-app.ts';

// ADR-0010: nothing on the web makes the app ask a Store by hand; the commands do.
describe('Routes that asked the Stores', () => {
  it.each([
    ['POST', '/api/catalogue/refresh/vomar'],
    ['POST', '/api/offers/fetch'],
    ['POST', '/api/connectors/health-check'],
  ])('%s %s is gone', async (method, path) => {
    const res = await createTestApp().app.request(path, { method });
    expect(res.status).toBe(404);
  });

  it('still tells which Stores are broken and how the refreshes went', async () => {
    const api = createTestApp();
    expect((await api.get('/api/connectors')).status).toBe(200);
    expect((await api.get('/api/catalogue/refreshes')).status).toBe(200);
  });
});
