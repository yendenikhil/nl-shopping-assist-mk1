import { describe, expect, it } from 'vitest';
import { checkForUpdates, type UpdateFetch } from '../../../src/features/updates/update-check.ts';
import { askedConnectors } from '../../../src/features/stores/chosen-stores.ts';
import { openDatabase } from '../../../src/db/database.ts';
import { VERSION } from '../../../src/price-sources/user-agent.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// #141, ADR-0015: a `withdrawn` notice stops the Installation asking that Store; a `broken` notice
// is shown; a "fixed in" newer than the running version is one line for Owners. Seam: the HTTP API of
// the real app, with a stand-in for GitHub: no test reaches GitHub.

const REPO = 'https://github.com/yendenikhil/nl-shopping-assist-mk1';
const [major, minor, patch] = VERSION.split('.').map(Number) as [number, number, number];
const newerTag = `v${major}.${minor}.${patch + 1}`;

const withdrawn = { text: 'Dirk asked us to stop.', releaseNotes: `${REPO}/releases/tag/v1.0.1` };
const broken = (fixedIn?: string) => ({ text: 'Prices fail.', issue: `${REPO}/issues/150`, ...(fixedIn ? { fixedIn } : {}) });

const melk = aListing({ store: 'dirk', name: 'Campina Halfvolle melk', priceCents: 119, sizeText: '1 l' });
const kaas = aListing({ store: 'ah', name: 'Old Amsterdam', priceCents: 429, sizeText: '150 g' });

function theApp(options: { member?: boolean } = {}) {
  const connectors = [new FakeConnector('dirk', [melk]), new FakeConnector('ah', [kaas])];
  if (options.member) {
    const db = openDatabase(':memory:');
    db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
    return createTestApp({ db, householdId: 2, connectors, listings: [melk, kaas] });
  }
  return createTestApp({ connectors, listings: [melk, kaas] });
}
type Api = ReturnType<typeof theApp>;

/** GitHub says these notices; the latest release is `tag`. */
const readNotices = (api: Api, stores: object, tag = `v${VERSION}`) => {
  const fetch: UpdateFetch = async (url) =>
    new Response(JSON.stringify(url.endsWith('/releases/latest') ? { tag_name: tag, html_url: `${REPO}/releases/tag/${tag}`, prerelease: false, draft: false } : { format: 1, stores }), { status: 200 });
  return checkForUpdates(api.deps, fetch, () => {});
};

const store = async (api: Api, code: string) => ((await api.get('/api/settings/stores')).body.stores as Array<Record<string, unknown>>).find((s) => s.code === code)!;

describe('a Withdrawn Store', () => {
  it('is no longer allowed, keeps everything, and Settings say why', async () => {
    const api = theApp();
    await api.refreshCatalogue();
    const listings = (api.deps.db.prepare('SELECT count(*) AS n FROM listings').get() as { n: number }).n;

    await readNotices(api, { dirk: { withdrawn } });

    expect(await store(api, 'dirk')).toMatchObject({ allowed: false, withdrawn });
    expect((api.deps.db.prepare('SELECT count(*) AS n FROM listings').get() as { n: number }).n).toBe(listings);
    expect(await store(api, 'ah')).toMatchObject({ allowed: true });
  });

  it('is told once to the Household that chose it, which keeps its choice', async () => {
    const api = theApp();
    await readNotices(api, { dirk: { withdrawn } });

    expect((await api.get('/api/settings/stores')).body.notices).toHaveLength(1);
    expect(await store(api, 'dirk')).toMatchObject({ used: true, allowed: false });
  });

  it('cannot be allowed by an Owner', async () => {
    const api = theApp();
    await readNotices(api, { dirk: { withdrawn } });

    const res = await api.patch('/api/settings/stores', { allowed: ['ah', 'dirk'] });

    expect(res.status).toBe(400);
    expect(await store(api, 'dirk')).toMatchObject({ allowed: false });
  });

  it('stays withdrawn when the Owner turns the check off', async () => {
    const api = theApp();
    await readNotices(api, { dirk: { withdrawn } });
    await api.patch('/api/updates', { enabled: false });

    expect(await store(api, 'dirk')).toMatchObject({ allowed: false, withdrawn });
  });

  it('is not allowed again by itself when the notice is lifted, but an Owner can allow it', async () => {
    const api = theApp();
    await readNotices(api, { dirk: { withdrawn } });

    await readNotices(api, {});

    expect(await store(api, 'dirk')).toMatchObject({ allowed: false });
    expect((await store(api, 'dirk')).withdrawn).toBeUndefined();
    expect((await api.patch('/api/settings/stores', { allowed: ['ah', 'dirk'] })).status).toBe(200);
    expect(await store(api, 'dirk')).toMatchObject({ allowed: true, used: true });
  });

  it('is not asked: only AH is', async () => {
    const api = theApp();
    await readNotices(api, { dirk: { withdrawn } });

    expect(askedConnectors(api.deps).map((c) => c.store)).toEqual(['ah']);
  });

  it('is said on every page and the List marks an Item only it sells', async () => {
    const api = theApp();
    await api.refreshCatalogue();
    const [first] = (await api.get('/api/search?q=melk')).body.results as Array<{ id: number }>;
    await api.post('/api/list/items', { listingId: first!.id });

    await readNotices(api, { dirk: { withdrawn } });

    expect((await api.get('/api/connectors')).body.withdrawn).toEqual([{ store: { code: 'dirk', name: 'Dirk' }, ...withdrawn }]);
    const [item] = (await api.get('/api/list')).body.items;
    expect(item.onlyAtUnusedStore).toMatchObject({ code: 'dirk', withdrawn: true });
  });
});

describe('a broken notice', () => {
  it('shows with the Store for a Household that chose it, and in Settings for Owners', async () => {
    const owner = theApp();
    await readNotices(owner, { dirk: { broken: broken() } });

    expect(await store(owner, 'dirk')).toMatchObject({ broken: broken() });
    expect((await owner.get('/api/connectors')).body.brokenNotices).toEqual([{ store: { code: 'dirk', name: 'Dirk' }, ...broken() }]);
  });

  it('shows to a Member only for a Store the Household chose, and not in Settings for a Store it does not', async () => {
    const member = theApp({ member: true });
    member.deps.db.prepare("DELETE FROM household_stores WHERE store = 'ah'").run();
    await readNotices(member, { dirk: { broken: broken() }, ah: { broken: broken() } });

    const { stores } = (await member.get('/api/settings/stores')).body as { stores: Array<{ code: string; broken?: unknown }> };
    expect(stores.find((s) => s.code === 'dirk')?.broken).toBeDefined();
    expect(stores.find((s) => s.code === 'ah')?.broken).toBeUndefined();
    expect((await member.get('/api/connectors')).body.brokenNotices.map((n: { store: { code: string } }) => n.store.code)).toEqual(['dirk']);
  });

  it('does not turn the Store off', async () => {
    const api = theApp();
    await readNotices(api, { dirk: { broken: broken() } });
    expect(await store(api, 'dirk')).toMatchObject({ allowed: true, used: true });
  });
});

describe('"fixed in" a newer version', () => {
  it('is one line for Owners while the Installation does not run it', async () => {
    const owner = theApp();
    await readNotices(owner, { dirk: { broken: broken(newerTag) } });

    expect((await owner.get('/api/connectors')).body.fixes).toEqual([{ store: { code: 'dirk', name: 'Dirk' }, version: newerTag.slice(1) }]);
  });

  it('is not shown to a Member, nor once the version runs', async () => {
    const member = theApp({ member: true });
    await readNotices(member, { dirk: { broken: broken(newerTag) } });
    expect((await member.get('/api/connectors')).body.fixes).toEqual([]);

    const owner = theApp();
    await readNotices(owner, { dirk: { broken: broken(`v${VERSION}`) } });
    expect((await owner.get('/api/connectors')).body.fixes).toEqual([]);
  });

  it('does not turn back on a Store a lasting Block switched off', async () => {
    const api = theApp();
    api.deps.db.prepare("DELETE FROM allowed_stores WHERE store = 'dirk'").run();
    api.deps.db.prepare("INSERT INTO store_blocks (store, lasting_since, lasting_reason) VALUES ('dirk', '2026-12-01T00:00:00Z', 'blocked')").run();

    await readNotices(api, { dirk: { broken: broken(newerTag) } }, newerTag);

    expect(await store(api, 'dirk')).toMatchObject({ allowed: false, stoppedBecause: 'blocked' });
  });
});
