import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold, currentMember } from '../households/households.ts';
import { isOwner } from '../members/members.ts';
import { installationActivity } from './installation-activity.ts';
import { UnknownEntryError, NotUndoableError, undoEntry } from '../list/undo.ts';
import { activityOf, findEntry, latestEntryId, type StoredEntry } from './activity.ts';
import { ConflictError } from './conflict.ts';

const view = ({ undoable: _undoable, changes: _changes, ...entry }: StoredEntry) => entry;

/**
 * The Household's Activity (ADR-0016), for its Members only:
 * GET /api/activity?limit=&before=&after= -> { entries, latest } newest first, `after` = only those newer than the id a page last saw (`latest`: the newest entry's id, 0 for none);
 * GET /api/activity/:id -> the entry; POST /api/activity/:id/undo -> { entry } the undo, or 409 { error: "changed since by Nik" }.
 */
export function activityRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  routes.get('/activity', (c) => {
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 100) || 100, 1), 500);
    const before = c.req.query('before') === undefined ? undefined : Number(c.req.query('before'));
    const after = c.req.query('after') === undefined ? undefined : Number(c.req.query('after'));
    const entries = activityOf(deps.db, currentHousehold(), currentMember(), { limit, before, after });
    return c.json({ entries: entries.map(view), latest: latestEntryId(deps.db, currentHousehold()) });
  });

  /**
   * The Installation activity (ADR-0016), for Owners only: what Owners did to the Installation and what was started by hand.
   * GET /api/installation-activity?limit=&before= -> { entries: [{ id, at, text }] } newest first. Nothing in it can be undone.
   */
  routes.get('/installation-activity', (c) => {
    if (!isOwner(deps.db, currentMember())) return c.json({ error: 'Only an Owner can do that' }, 403);
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 100) || 100, 1), 500);
    const before = c.req.query('before') === undefined ? undefined : Number(c.req.query('before'));
    return c.json({ entries: installationActivity(deps.db, { limit, before }) });
  });

  routes.get('/activity/:id', (c) => {
    const entry = findEntry(deps.db, currentHousehold(), currentMember(), Number(c.req.param('id')));
    return entry ? c.json(view(entry)) : c.json({ error: 'No such entry' }, 404);
  });

  routes.post('/activity/:id/undo', async (c) => {
    try {
      const id = await undoEntry(deps, Number(c.req.param('id')));
      const entry = findEntry(deps.db, currentHousehold(), currentMember(), id)!;
      c.header('X-Activity-Entry', String(id));
      return c.json({ entry: view(entry) });
    } catch (error) {
      if (error instanceof UnknownEntryError) return c.json({ error: error.message }, 404);
      if (error instanceof NotUndoableError) return c.json({ error: error.message }, 400);
      if (error instanceof ConflictError) return c.json({ error: error.message }, 409);
      throw error;
    }
  });

  return routes;
}
