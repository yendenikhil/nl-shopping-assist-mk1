import { afterEach, expect, it, vi } from 'vitest';
import { createTestApp } from '../../support/test-app.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('gives the address of the source code, the project\'s own by default', async () => {
  const api = createTestApp();

  expect(await api.get('/api/about')).toEqual({
    status: 200,
    body: { sourceUrl: 'https://github.com/yendenikhil/nl-shopping-assist-mk1' },
  });
});

it('gives the address of a changed copy when SOURCE_URL is set', async () => {
  vi.stubEnv('SOURCE_URL', 'https://example.org/my-fork');
  const res = await createTestApp().get('/api/about');

  expect(res.body).toEqual({ sourceUrl: 'https://example.org/my-fork' });
});
