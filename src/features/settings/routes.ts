import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import type { SignInVariables } from '../members/auth.ts';
import { isOwner } from '../members/members.ts';
import { InvalidStoresError, markNoticesTold, pendingNotices, storeChoices, updateStoresAndCheck } from '../stores/chosen-stores.ts';
import { getSettings, InvalidSettingsError, updateSettings } from './settings.ts';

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
    try {
      return c.json(updateSettings(deps.db, currentHousehold(), body as Record<string, unknown>));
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
    return c.json({ stores: storeChoices(deps.db, household), notices: pendingNotices(deps.db, household) });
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
      return c.json({ ...(await updateStoresAndCheck(deps, household, body)), notices: pendingNotices(deps.db, household) });
    } catch (error) {
      if (error instanceof InvalidStoresError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  return routes;
}
