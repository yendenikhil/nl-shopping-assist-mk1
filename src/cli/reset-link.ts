/**
 * Makes a reset link for any Member, an Owner included, and prints it (ADR-0012, #136). It is how
 * an Owner who forgot their password gets back in. The link works once, for 24 hours.
 *   docker compose exec app npm run reset:link -- "Nik"
 * Prefix the printed path with the address you open the app at.
 */
import { productionDeps } from '../config.ts';
import { makeResetLink } from '../features/members/resets.ts';

const name = process.argv.slice(2).join(' ');
const deps = productionDeps();
try {
  if (!name) throw new Error('Name the Member: npm run reset:link -- "Nik"');
  const link = makeResetLink(deps.db, name, deps.clock.now());
  if (!link) throw new Error(`There is no Member named "${name}".`);
  console.log(`Open ${link.path} on the app's address, e.g. http://localhost:3000${link.path}`);
  console.log(`It works once and stops at ${link.expiresAt}.`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
