import { describe, expect, it } from 'vitest';
import { VERSION } from '../../../src/price-sources/user-agent.ts';
import { checkForUpdates, type UpdateFetch } from '../../../src/features/updates/update-check.ts';
import { openDatabase } from '../../../src/db/database.ts';
import { createTestApp } from '../../support/test-app.ts';

// #140, ADR-0015: once a day the Installation reads the latest release and notices.json from GitHub.
// Tested with a stand-in for fetch: no test reaches GitHub.

const [major, minor, patch] = VERSION.split('.').map(Number) as [number, number, number];
const REPO = 'https://github.com/yendenikhil/nl-shopping-assist-mk1';
const patchTag = `v${major}.${minor}.${patch + 1}`;
const majorTag = `v${major + 1}.0.0`;

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A GitHub that answers with `release` and `notices`; a string is a body, `'down'` a failed request. */
function github(answers: { release?: unknown; notices?: unknown }) {
  const calls: Call[] = [];
  const fetch: UpdateFetch = async (url, init) => {
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const answer = url.endsWith('/releases/latest') ? answers.release : answers.notices;
    if (answer === 'down' || answer === undefined) throw new Error('connect ETIMEDOUT');
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  return { fetch, calls };
}

const release = (tag: string, extra: object = {}) => ({ tag_name: tag, html_url: `${REPO}/releases/tag/${tag}`, prerelease: false, draft: false, ...extra });
const noNotices = { format: 1, stores: {} };

/** Signed in as a plain Member: Household 2's, not an Owner. */
function aMember() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  return createTestApp({ db, householdId: 2 });
}

describe('the daily update check', () => {
  it('asks GitHub for the latest release and notices.json, with no token and a User-Agent without the version', async () => {
    const api = createTestApp();
    const gh = github({ release: release(patchTag), notices: noNotices });

    await checkForUpdates(api.deps, gh.fetch);

    expect(gh.calls.map((call) => call.url).sort()).toEqual([
      'https://api.github.com/repos/yendenikhil/nl-shopping-assist-mk1/releases/latest',
      'https://raw.githubusercontent.com/yendenikhil/nl-shopping-assist-mk1/main/notices.json',
    ]);
    for (const call of gh.calls) {
      expect(call.headers['user-agent']).toBe('shopping-assist-nl');
      expect(call.headers.authorization).toBeUndefined();
      expect(call.headers.cookie).toBeUndefined();
    }
  });

  it('asks nothing while the Owner has turned it off', async () => {
    const api = createTestApp();
    await api.patch('/api/updates', { enabled: false });
    const gh = github({ release: release(patchTag), notices: noNotices });

    await checkForUpdates(api.deps, gh.fetch);

    expect(gh.calls).toEqual([]);
  });

  it('only logs a failure, and keeps the last good answer', async () => {
    const api = createTestApp();
    await checkForUpdates(api.deps, github({ release: release(patchTag), notices: noNotices }).fetch);
    const logged: string[] = [];

    await checkForUpdates(api.deps, github({ release: 'down', notices: 'down' }).fetch, (line) => logged.push(line));

    expect(logged.length).toBe(2);
    expect(((await api.get('/api/updates')).body as { newer: { version: string } }).newer.version).toBe(patchTag.slice(1));
  });

  it('keeps the last good notices when the file is in a format it does not know', async () => {
    const api = createTestApp();
    const broken = { text: 'Prices fail.', issue: `${REPO}/issues/150` };
    await checkForUpdates(api.deps, github({ release: release(patchTag), notices: { format: 1, stores: { dirk: { broken } } } }).fetch);

    await checkForUpdates(api.deps, github({ release: release(patchTag), notices: { format: 2, stores: {} } }).fetch, () => {});

    const row = api.deps.db.prepare('SELECT notices FROM update_check').get() as { notices: string };
    expect(JSON.parse(row.notices)).toEqual({ dirk: { broken } });
  });

  it('keeps the release when only the notices fail, and the notices when only the release fails', async () => {
    const api = createTestApp();
    await checkForUpdates(api.deps, github({ release: release(patchTag), notices: 'down' }).fetch, () => {});
    expect(((await api.get('/api/updates')).body as { newer?: unknown }).newer).toBeDefined();
  });
});

describe('Settings: the version', () => {
  it('shows a Member the running version and nothing about updates', async () => {
    const member = aMember();
    await checkForUpdates(member.deps, github({ release: release(patchTag), notices: noNotices }).fetch);

    const res = await member.get('/api/updates');

    expect(res).toEqual({ status: 200, body: { version: VERSION } });
  });

  it('shows an Owner a newer stable release', async () => {
    const owner = createTestApp();
    await checkForUpdates(owner.deps, github({ release: release(patchTag), notices: noNotices }).fetch);

    const res = await owner.get('/api/updates');

    expect(res.body).toEqual({
      version: VERSION,
      enabled: true,
      newer: { version: patchTag.slice(1), url: `${REPO}/releases/tag/${patchTag}`, newMajor: false },
    });
  });

  it('warns the Owner when the newer release is a new major', async () => {
    const owner = createTestApp();
    await checkForUpdates(owner.deps, github({ release: release(majorTag), notices: noNotices }).fetch);

    expect(((await owner.get('/api/updates')).body as { newer: { newMajor: boolean } }).newer.newMajor).toBe(true);
  });

  it.each([
    ['the running version', `v${VERSION}`],
    ['an older version', 'v0.0.1'],
    ['a release candidate', `v${major + 1}.0.0-rc.1`],
    ['something that is not a version', 'nightly'],
  ])('shows nothing newer for %s', async (_, tag) => {
    const owner = createTestApp();
    await checkForUpdates(owner.deps, github({ release: release(tag), notices: noNotices }).fetch);

    expect(((await owner.get('/api/updates')).body as { newer?: unknown }).newer).toBeUndefined();
  });

  it('never counts a pre-release, nor a draft', async () => {
    const owner = createTestApp();
    await checkForUpdates(owner.deps, github({ release: release(majorTag, { prerelease: true }), notices: noNotices }).fetch);
    expect(((await owner.get('/api/updates')).body as { newer?: unknown }).newer).toBeUndefined();
    await checkForUpdates(owner.deps, github({ release: release(majorTag, { draft: true }), notices: noNotices }).fetch);
    expect(((await owner.get('/api/updates')).body as { newer?: unknown }).newer).toBeUndefined();
  });

  it('links only into this repo', async () => {
    const owner = createTestApp();
    await checkForUpdates(owner.deps, github({ release: release(patchTag, { html_url: 'https://evil.example/' }), notices: noNotices }).fetch);

    expect(((await owner.get('/api/updates')).body as { newer?: unknown }).newer).toBeUndefined();
  });
});

describe('the Owner switch', () => {
  it('is on by default and has no .env setting', async () => {
    const owner = createTestApp();
    expect(((await owner.get('/api/updates')).body as { enabled: boolean }).enabled).toBe(true);
  });

  it('is turned off and on by an Owner', async () => {
    const owner = createTestApp();
    expect((await owner.patch('/api/updates', { enabled: false })).body).toMatchObject({ enabled: false });
    expect((await owner.patch('/api/updates', { enabled: true })).body).toMatchObject({ enabled: true });
  });

  it('is refused to a Member', async () => {
    const member = aMember();
    expect((await member.patch('/api/updates', { enabled: false })).status).toBe(403);
  });

  it('rejects anything but true or false', async () => {
    const owner = createTestApp();
    expect((await owner.patch('/api/updates', { enabled: 'no' })).status).toBe(400);
  });
});

it('opens on a fresh database with the check on and nothing read', () => {
  const db = openDatabase(':memory:');
  expect(db.prepare('SELECT enabled, latest_tag, notices FROM update_check').all()).toEqual([{ enabled: 1, latest_tag: null, notices: null }]);
});
