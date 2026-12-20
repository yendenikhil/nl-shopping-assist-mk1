import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../support/test-app.ts';

describe('Health route', () => {
  it('answers 200 ok and nothing else', async () => {
    const res = await createTestApp().app.request('/api/health');

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });
});
