import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold, currentMember } from '../households/households.ts';
import { latestEntryOf } from '../activity/activity.ts';
import type { SignInVariables } from '../members/auth.ts';
import { isOwner } from '../members/members.ts';
import { InvalidStoresError, markNoticesTold, pendingNotices, storeChoices, updateStoresAndCheck } from '../stores/chosen-stores.ts';
import { announce, announcing } from '../activity/announce.ts';
import { checkNtfyServer, getSettings, InvalidSettingsError, setNtfyServer, updateSettings } from './settings.ts';

export function settingsRoutes(deps: AppDeps): Hono<SignInVariables> {
  const routes = new Hono<SignInVariables>();

  /** Every setting's current value (defaults included). */
  routes.get('/settings', (c) => c.json(getSettings(deps.db, currentHousehold())));

  /** Change some settings: { moveThresholdCents?, storeCap?, ... }. All or nothing; 400 if invalid. */
  routes.patch('/settings', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body must be JSON' }, 400);
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return c.json({ error: 'Body must be an object of settings' }, 400);
    }
    // The ntfy server is the Installation's, and only an Owner sets it (ADR-0013).
    const { ntfyServerUrl, ...own } = body as Record<string, unknown>;
    const settingServer = 'ntfyServerUrl' in body;
    if (settingServer && !isOwner(deps.db, c.get('member'))) return c.json({ error: 'Only an Owner can do that' }, 403);
    try {
      if (settingServer) checkNtfyServer(ntfyServerUrl);
      const household = currentHousehold();
      // Nothing is changed unless all of it is acceptable: the Household's part first, which throws.
      if (Object.keys(own).length > 0 || !settingServer) {
        announcing(c, deps.db, () => updateSettings(deps.db, deps.clock, household, own));
      }
      if (settingServer) setNtfyServer(deps.db, ntfyServerUrl);
      return c.json(getSettings(deps.db, household));
    } catch (error) {
      if (error instanceof InvalidSettingsError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  /**
   * The allowed Stores and the Household's "Stores we use" -> { stores: [{ code, name, allowed, used }], notices }.
   * `notices`: Stores the Household chose that the Owner no longer allows, not told yet (ADR-0014).
   */
  routes.get('/settings/stores', (c) => {
    const household = currentHousehold();
    return c.json({ stores: storeChoices(deps.db, household, { owner: isOwner(deps.db, c.get('member')) }), notices: pendingNotices(deps.db, household) });
  });

  /** The Household has been shown its notices: they are not shown again. */
  routes.post('/settings/stores/notices/told', (c) => {
    markNoticesTold(deps.db, currentHousehold());
    return c.json({ notices: [] });
  });

  /**
   * Change { allowed?: codes, used?: codes }; the Household may use only allowed Stores. 400 if invalid.
   * A Store allowed again after a lasting Block gets one health check at once: `refused` names those
   * that failed it, which stay off.
   */
  routes.patch('/settings/stores', async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return c.json({ error: 'Body must be an object' }, 400);
    // Only an Owner changes which Stores the Installation allows (ADR-0012).
    if ('allowed' in body && !isOwner(deps.db, c.get('member'))) return c.json({ error: 'Only an Owner can do that' }, 403);
    try {
      const household = currentHousehold();
      const before = latestEntryOf(deps.db, household, currentMember());
      const updated = await updateStoresAndCheck(deps, household, body, isOwner(deps.db, c.get('member')));
      announce(c, deps.db, before);
      return c.json({ ...updated, notices: pendingNotices(deps.db, household) });
    } catch (error) {
      if (error instanceof InvalidStoresError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  return routes;
}
