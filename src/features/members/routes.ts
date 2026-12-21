import { Hono, type Context } from 'hono';
import { currentHousehold } from '../households/households.ts';
import type { SignInVariables } from './auth.ts';
import type { AppDeps } from '../../deps.ts';
import { InvalidStoresError } from '../stores/chosen-stores.ts';
import { INSTALLER_TEXT, INSTALLER_TEXT_LINK } from './installer-text.ts';
import { createInvitation, InvalidHouseholdError, InvalidInvitationError, invitationPage, joinWithInvitation } from './invitations.ts';
import { CannotRemoveError, householdMembers, isOwner, NameTakenError, removeMember, setOwner } from './members.ts';
import { hashPassword, isAllowedPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './passwords.ts';
import { GuessingLimits } from './guessing.ts';
import { codeMatches } from './setup-code.ts';
import { completeSetup, InvalidSetupError, setupState } from './setup.ts';
import { endOtherSignIns, endSignIn, signedInMember, setSessionCookie, startSignIn } from './sign-ins.ts';
import { verifyPassword } from './passwords.ts';
import { makeResetLinkFor, resetLinkMember, useResetLink } from './resets.ts';

const NAME_MAX = 100;
const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && value.trim().length <= max ? value.trim() : undefined;

export function memberRoutes(deps: AppDeps): Hono<SignInVariables> {
  const routes = new Hono<SignInVariables>();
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

  /** Makes an Invitation to the signed-in Member's own Household -> { token, expiresAt }. */
  routes.post('/invitations', (c) => c.json(createInvitation(deps.db, c.get('member'), deps.clock.now()), 201));

  /** What the join page shows; 404 for an Invitation that is unknown, used or expired. */
  routes.get('/invitations/:token', (c) => {
    const page = invitationPage(deps.db, c.req.param('token'), deps.clock.now());
    return page ? c.json(page) : c.json({ error: 'Not found' }, 404);
  });

  /** { name, password }: joins the Household as a new Member and signs them in. 404 for a bad Invitation, 400 for the rest. */
  routes.post('/invitations/:token', async (c) => {
    const token = c.req.param('token');
    if (!invitationPage(deps.db, token, deps.clock.now())) return c.json({ error: 'Not found' }, 404);
    const body: unknown = await c.req.json().catch(() => undefined);
    const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const name = text(input.name, NAME_MAX);
    if (!name) return c.json({ error: 'Enter your name' }, 400);
    if (!isAllowedPassword(input.password)) {
      return c.json({ error: `A password has ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters` }, 400);
    }
    const passwordHash = await hashPassword(input.password);
    try {
      const household = text(input.household, NAME_MAX);
      const joined = joinWithInvitation(deps.db, token, { name, passwordHash, now: deps.clock.now(), household, stores: input.stores });
      setSessionCookie(c, joined.signIn);
      return c.json({ name, household: joined.household }, 201);
    } catch (error) {
      if (error instanceof InvalidInvitationError) return c.json({ error: 'Not found' }, 404);
      if (error instanceof InvalidStoresError || error instanceof InvalidHouseholdError || error instanceof NameTakenError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  /** The Members of the signed-in Member's Household -> { members: [{ id, name, owner, you }], youAreOwner }. */
  routes.get('/members', (c) => {
    const me = c.get('member');
    return c.json({
      members: householdMembers(deps.db, currentHousehold()).map((member) => ({ ...member, you: member.id === me })),
      youAreOwner: isOwner(deps.db, me),
    });
  });

  /**
   * Removes a Member: their sign-ins end at once. A Member removes their own Household's people; an Owner
   * removes anyone. Only an Owner removes an Owner (403). 404 for anyone else, 400 for the last Owner.
   */
  routes.delete('/members/:id', (c) => {
    try {
      const anywhere = isOwner(deps.db, c.get('member'));
      const target = Number(c.req.param('id'));
      const inHousehold = householdMembers(deps.db, currentHousehold()).some((member) => member.id === target);
      if (!anywhere && inHousehold && isOwner(deps.db, target)) return c.json({ error: 'Only an Owner can remove an Owner' }, 403);
      return removeMember(deps.db, deps.clock, anywhere ? undefined : currentHousehold(), target) ? c.json({ removed: true }) : c.json({ error: 'Not found' }, 404);
    } catch (error) {
      if (error instanceof CannotRemoveError) return c.json({ error: error.message }, 400);
      throw error;
    }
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

  /** { owner: boolean }: an Owner makes a Member an Owner or takes the right away. 403 for a Member, 400 for the last Owner. */
  routes.put('/members/:id/owner', async (c) => {
    if (!isOwner(deps.db, c.get('member'))) return c.json({ error: 'Only an Owner can do that' }, 403);
    const body: unknown = await c.req.json().catch(() => undefined);
    const owner = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).owner : undefined;
    if (typeof owner !== 'boolean') return c.json({ error: 'owner must be true or false' }, 400);
    try {
      return setOwner(deps.db, deps.clock, Number(c.req.param('id')), owner) ? c.json({ owner }) : c.json({ error: 'No such Member' }, 404);
    } catch (error) {
      if (error instanceof CannotRemoveError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  /** An Owner makes a reset link for any Member (#136). 403 for a Member who is not an Owner. */
  routes.post('/members/:id/reset', (c) => {
    const signedIn = signedInMember(deps.db, c, deps.clock.now());
    const maker = signedIn && deps.db.prepare('SELECT is_owner FROM members WHERE id = ?').get(signedIn.member);
    if (!maker || maker.is_owner !== 1) return c.json({ error: 'Only an Owner can do that' }, 403);
    const link = makeResetLinkFor(deps.db, Number(c.req.param('id')), deps.clock.now());
    return link ? c.json(link, 201) : c.json({ error: 'No such Member' }, 404);
  });

  /** Whose password a reset link replaces; 404 for an unknown, used or expired link. */
  routes.get('/resets/:token', (c) => {
    const member = resetLinkMember(deps.db, c.req.param('token'), deps.clock.now());
    return member ? c.json({ name: member.name }) : c.json({ error: 'This link is used up or has expired' }, 404);
  });

  /** { password }: sets the new password through the link and ends the Member's other sign-ins. */
  routes.post('/resets/:token', async (c) => {
    const token = c.req.param('token');
    if (!resetLinkMember(deps.db, token, deps.clock.now())) return c.json({ error: 'This link is used up or has expired' }, 404);
    const body: unknown = await c.req.json().catch(() => undefined);
    const password = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).password : undefined;
    if (!isAllowedPassword(password)) return c.json({ error: `A password has ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters` }, 400);
    if (!useResetLink(deps.db, token, await hashPassword(password), deps.clock.now())) {
      return c.json({ error: 'This link is used up or has expired' }, 404);
    }
    return c.json({ reset: true });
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
