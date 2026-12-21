/**
 * Runs the daily Connector health check once and exits: one cheap real request per Connector,
 * setting or clearing each Store's "Connector broken". Exits with code 1 if any check failed.
 *   npm run check:connectors
 */
import { productionDeps } from '../config.ts';
import { recordByHand } from '../features/activity/installation-activity.ts';
import { checkConnectorHealth } from '../features/connector-status/health-check.ts';

const deps = productionDeps();

try {
  recordByHand(deps, 'health_checked', 'started a health check by hand');
  const results = await checkConnectorHealth(deps);
  for (const result of results) {
    if (result.ok) console.log(`${result.store}: ok`);
    else console.error(`${result.store}: Connector broken: ${result.error}`);
  }
  if (results.some((result) => !result.ok)) process.exitCode = 1;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
