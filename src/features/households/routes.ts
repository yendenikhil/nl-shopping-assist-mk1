import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import type { SignInVariables } from '../members/auth.ts';
import { createInvitation } from '../members/invitations.ts';
import { isOwner } from '../members/members.ts';
import { currentHousehold, deleteHousehold, householdsWithMembers, LastOwnerError } from './households.ts';

/** What only an Owner does with Households (ADR-0012, #135): see them, make one through an Invitation, delete one. */
export function householdRoutes(deps: AppDeps): Hono<SignInVariables> {
  const routes = new Hono<SignInVariables>();

  routes.use('/households', async (c, next) => (isOwner(deps.db, c.get('member')) ? next() : c.json({ error: 'Only an Owner can do that' }, 403)));
  routes.use('/households/*', async (c, next) => (isOwner(deps.db, c.get('member')) ? next() : c.json({ error: 'Only an Owner can do that' }, 403)));

  /** Every Household's name and Members' names -> { households: [{ id, name, you, members: [{ id, name, owner, you }] }] }. Never a List, Trip or Match. */
  routes.get('/households', (c) => {
    const me = c.get('member');
    const mine = currentHousehold();
    return c.json({
      households: householdsWithMembers(deps.db).map((household) => ({
        ...household,
        you: household.id === mine,
        members: household.members.map((member) => ({ ...member, you: member.id === me })),
      })),
    });
  });

  /** Makes an Invitation to a Household that does not exist yet -> { token, expiresAt }. Using it makes the Household. */
  routes.post('/households', (c) => c.json(createInvitation(deps.db, c.get('member'), deps.clock.now(), { newHousehold: true }), 201));

  /** Deletes a Household with its data and its Members' sign-ins. 404 for an unknown one, 400 when it holds the last Owner. */
  routes.delete('/households/:id', (c) => {
    try {
      return deleteHousehold(deps.db, deps.clock, Number(c.req.param('id'))) ? c.json({ deleted: true }) : c.json({ error: 'Not found' }, 404);
    } catch (error) {
      if (error instanceof LastOwnerError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  return routes;
}
