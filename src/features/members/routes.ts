import { Hono, type Context } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { InvalidStoresError } from '../stores/chosen-stores.ts';
import { INSTALLER_TEXT, INSTALLER_TEXT_LINK } from './installer-text.ts';
import { NameTakenError } from './members.ts';
import { hashPassword, isAllowedPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './passwords.ts';
import { GuessingLimits } from './guessing.ts';
import { codeMatches } from './setup-code.ts';
import { completeSetup, InvalidSetupError, setupState } from './setup.ts';
import { endOtherSignIns, endSignIn, signedInMember, setSessionCookie, startSignIn } from './sign-ins.ts';
import { verifyPassword } from './passwords.ts';

const NAME_MAX = 100;
const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && value.trim().length <= max ? value.trim() : undefined;

export function memberRoutes(deps: AppDeps): Hono {
  const routes = new Hono();
  const guessing = new GuessingLimits();
  const slowDown = (c: Context) => c.json({ error: 'Too many tries. Wait a minute and try again' }, 429);

  /** What the setup page shows; 404 once an Owner exists, so the page is gone. */
  routes.get('/setup', (c) => {
    const state = setupState(deps.db);
    if (!state) return c.json({ error: 'Not found' }, 404);
    return c.json({ ...state, installerText: INSTALLER_TEXT, installerTextLink: INSTALLER_TEXT_LINK });
  });

  /**
   * { code, household, name, password, stores }: makes the first Owner and their Household, allows
   * and chooses the ticked Stores and signs the Owner in. 403 for a wrong code, 400 for the rest.
   */
  routes.post('/setup', async (c) => {
    if (!setupState(deps.db)) return c.json({ error: 'Not found' }, 404);
    if (guessing.paused(deps.clock.now())) return slowDown(c);
    const body: unknown = await c.req.json().catch(() => undefined);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return c.json({ error: 'Body must be an object' }, 400);
    const input = body as Record<string, unknown>;
    if (!codeMatches(input.code, deps.setupCode)) {
      guessing.failed(undefined, deps.clock.now());
      return c.json({ error: 'That is not the setup code. Read it from the container log.' }, 403);
    }
    const household = text(input.household, NAME_MAX);
    const name = text(input.name, NAME_MAX);
    if (!household) return c.json({ error: 'Name your Household' }, 400);
    if (!name) return c.json({ error: 'Enter your name' }, 400);
    if (!isAllowedPassword(input.password)) {
      return c.json({ error: `A password has ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters` }, 400);
    }
    if (!Array.isArray(input.stores) || !input.stores.every((store) => typeof store === 'string')) {
      return c.json({ error: 'stores must be a list of Store codes' }, 400);
    }
    const passwordHash = await hashPassword(input.password);
    try {
      const token = completeSetup(deps.db, { household, name, passwordHash, stores: input.stores, now: deps.clock.now() });
      setSessionCookie(c, token);
      return c.json({ household, name }, 201);
    } catch (error) {
      if (error instanceof InvalidSetupError) return c.json({ error: 'Not found' }, 404);
      if (error instanceof InvalidStoresError || error instanceof NameTakenError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  /**
   * { name, password }: signs in. A wrong password and an unknown name answer alike, in the same
   * time (the unknown name is checked against a stand-in hash).
   */
  routes.post('/login', async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    if (!guessing.allows(name, deps.clock.now())) return slowDown(c);
    const member = memberNamed(deps, name);
    const stored = member?.passwordHash ?? (await standInHash());
    const right = await verifyPassword(password, stored);
    if (!member || !right) {
      guessing.failed(name, deps.clock.now());
      return c.json({ error: 'Wrong name or password' }, 401);
    }
    guessing.succeeded(name);
    setSessionCookie(c, startSignIn(deps.db, member.id, deps.clock.now()));
    return c.json({ name: member.name, household: member.household });
  });

  /**
   * { current, password }: the signed-in Member changes their password after giving the current
   * one. 403 for a wrong current password (counted like a wrong sign-in), 400 for a new one of a
   * disallowed length. Their other sign-ins end; this one stays.
   */
  routes.post('/password', async (c) => {
    const signedIn = signedInMember(deps.db, c, deps.clock.now());
    if (!signedIn) return c.json({ error: 'Sign in first' }, 401);
    const body: unknown = await c.req.json().catch(() => undefined);
    const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const member = memberById(deps, signedIn.member);
    if (!member) return c.json({ error: 'Sign in first' }, 401);
    if (!guessing.allows(member.name, deps.clock.now())) return slowDown(c);
    const right = typeof input.current === 'string' && (await verifyPassword(input.current, member.passwordHash));
    if (!right) {
      guessing.failed(member.name, deps.clock.now());
      return c.json({ error: 'That is not your current password' }, 403);
    }
    if (!isAllowedPassword(input.password)) {
      return c.json({ error: `A password has ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters` }, 400);
    }
    guessing.succeeded(member.name);
    deps.db.prepare('UPDATE members SET password_hash = ? WHERE id = ?').run(await hashPassword(input.password), member.id);
    endOtherSignIns(deps.db, c, member.id);
    return c.json({ changed: true });
  });

  /** Ends all of the signed-in Member's sign-ins, this one too. There is no list of devices. */
  routes.post('/sign-out-everywhere', (c) => {
    const signedIn = signedInMember(deps.db, c, deps.clock.now());
    if (!signedIn) return c.json({ error: 'Sign in first' }, 401);
    deps.db.prepare('DELETE FROM sign_ins WHERE member_id = ?').run(signedIn.member);
    endSignIn(deps.db, c);
    return c.json({ signedOut: true });
  });

  /** Signs this browser out. */
  routes.post('/logout', (c) => {
    endSignIn(deps.db, c);
    return c.json({ signedOut: true });
  });

  return routes;
}

let standIn: Promise<string> | undefined;
const standInHash = () => (standIn ??= hashPassword('a password nobody has'));

function memberNamed(deps: AppDeps, name: string) {
  const row = deps.db
    .prepare('SELECT m.id, m.name, m.password_hash, h.name AS household FROM members m JOIN households h ON h.id = m.household_id WHERE m.name = ?')
    .get(name);
  return row ? { id: Number(row.id), name: String(row.name), passwordHash: String(row.password_hash), household: String(row.household) } : undefined;
}

function memberById(deps: AppDeps, id: number) {
  const row = deps.db.prepare('SELECT id, name, password_hash FROM members WHERE id = ?').get(id);
  return row ? { id: Number(row.id), name: String(row.name), passwordHash: String(row.password_hash) } : undefined;
}
