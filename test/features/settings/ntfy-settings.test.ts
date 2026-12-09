import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../support/test-app.ts';

describe('ntfy settings', () => {
  it('has no ntfy server or topic until the household sets them', async () => {
    const api = createTestApp();

    const res = await api.get('/api/settings');

    expect(res.body).toMatchObject({ ntfyServerUrl: '', ntfyTopic: '' });
  });

  it('keeps the ntfy server URL and topic, tidied up', async () => {
    const api = createTestApp();

    const res = await api.patch('/api/settings', {
      ntfyServerUrl: ' https://ntfy.example.test/ ',
      ntfyTopic: ' boodschappen_1 ',
    });

    expect(res.status).toBe(200);
    expect((await api.get('/api/settings')).body).toMatchObject({
      ntfyServerUrl: 'https://ntfy.example.test',
      ntfyTopic: 'boodschappen_1',
    });
  });

  it('clears them again with a blank value', async () => {
    const api = createTestApp();
    await api.patch('/api/settings', { ntfyServerUrl: 'http://pi:8080', ntfyTopic: 'deals' });

    await api.patch('/api/settings', { ntfyServerUrl: '', ntfyTopic: '  ' });

    expect((await api.get('/api/settings')).body).toMatchObject({ ntfyServerUrl: '', ntfyTopic: '' });
  });

  it.each([
    { ntfyServerUrl: 'ntfy.example.test' },
    { ntfyServerUrl: 'ftp://ntfy.example.test' },
    { ntfyServerUrl: 'https://user:secret@ntfy.example.test' },
    { ntfyServerUrl: 'https://ntfy.example.test/?x=1' },
    { ntfyServerUrl: 42 },
    { ntfyTopic: 'two words' },
    { ntfyTopic: 'a/b' },
    { ntfyTopic: 'x'.repeat(65) },
  ])('rejects %o', async (change) => {
    const api = createTestApp();

    const res = await api.patch('/api/settings', change);

    expect(res.status).toBe(400);
  });
});
