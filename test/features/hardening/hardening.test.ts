import { describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../support/test-app.ts';

describe('security headers', () => {
  it('are on every response, errors and unknown paths included', async () => {
    const api = createTestApp();
    for (const path of ['/api/settings', '/api/nothing-here', '/index.html']) {
      const res = await api.app.request(path);
      expect(res.headers.get('content-security-policy')).toBe(
        "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
      );
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('same-origin');
      expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    }
  });
});

describe('request size', () => {
  it('refuses a body over 64 KiB on /api with 413', async () => {
    const api = createTestApp();
    const res = await api.app.request('/api/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ntfyTopic: 'x'.repeat(65 * 1024) }),
    });
    expect(res.status).toBe(413);
  });
});

describe('internal errors', () => {
  it('answer only "Something went wrong" and go to the log', async () => {
    const api = createTestApp();
    api.deps.db.close();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await api.app.request('/api/settings');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Something went wrong' });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
