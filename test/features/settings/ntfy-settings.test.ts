import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { createTestApp } from '../../support/test-app.ts';

describe('the ntfy server belongs to the Installation', () => {
  async function installation() {
    const db = openDatabase(':memory:');
    db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
    const owner = createTestApp({ db });
    const member = createTestApp({ db, householdId: 2 });
    return { owner, member };
  }

  it('is set by an Owner for every Household, each keeping its own topic', async () => {
    const { owner, member } = await installation();

    await owner.patch('/api/settings', { ntfyServerUrl: 'http://pi:8080', ntfyTopic: 'one' });
    await member.patch('/api/settings', { ntfyTopic: 'two' });

    expect((await member.get('/api/settings')).body).toMatchObject({ ntfyServerUrl: 'http://pi:8080', ntfyTopic: 'two' });
    expect((await owner.get('/api/settings')).body).toMatchObject({ ntfyServerUrl: 'http://pi:8080', ntfyTopic: 'one' });
  });

  it('is refused to a Member with 403, the rest of that change too', async () => {
    const { owner, member } = await installation();

    const res = await member.patch('/api/settings', { ntfyServerUrl: 'http://evil.test', ntfyTopic: 'two' });

    expect(res.status).toBe(403);
    expect((await owner.get('/api/settings')).body.ntfyServerUrl).toBe('https://ntfy.sh');
    expect((await member.get('/api/settings')).body.ntfyTopic).toBe('');
  });

  it('stays unchanged when something else in the same change is invalid', async () => {
    const { owner } = await installation();

    expect((await owner.patch('/api/settings', { ntfyServerUrl: 'http://pi:8080', ntfyTopic: 'a/b' })).status).toBe(400);

    expect((await owner.get('/api/settings')).body.ntfyServerUrl).toBe('https://ntfy.sh');
  });
});

describe('ntfy settings', () => {
  it('uses ntfy.sh and has no topic until set', async () => {
    const api = createTestApp();

    const res = await api.get('/api/settings');

    expect(res.body).toMatchObject({ ntfyServerUrl: 'https://ntfy.sh', ntfyTopic: '' });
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

  it('goes back to ntfy.sh, and no topic, with a blank value', async () => {
    const api = createTestApp();
    await api.patch('/api/settings', { ntfyServerUrl: 'http://pi:8080', ntfyTopic: 'deals' });

    await api.patch('/api/settings', { ntfyServerUrl: '', ntfyTopic: '  ' });

    expect((await api.get('/api/settings')).body).toMatchObject({ ntfyServerUrl: 'https://ntfy.sh', ntfyTopic: '' });
  });

  it('refuses no address: private, local and Tailscale ones included', async () => {
    const api = createTestApp();
    for (const url of ['http://192.168.1.20:8080', 'http://localhost', 'http://100.64.0.5', 'https://[::1]:2586']) {
      expect((await api.patch('/api/settings', { ntfyServerUrl: url })).status).toBe(200);
    }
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
