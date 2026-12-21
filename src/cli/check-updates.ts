/**
 * Runs the daily update check once and exits (#140, ADR-0015): reads GitHub's latest release and
 * notices.json. A failure is logged and is not an error: the last good answer stays.
 *   node src/cli/check-updates.ts
 */
import { productionDeps } from '../config.ts';
import { checkForUpdates } from '../features/updates/update-check.ts';

const deps = productionDeps();
try {
  await checkForUpdates(deps);
} finally {
  deps.db.close();
}
