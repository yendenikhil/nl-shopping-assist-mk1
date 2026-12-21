/**
 * Refreshes one Store's Catalogue, or every Store's, from the Store itself and exits. Prints the
 * counts per Store, or why one failed (then with code 1, and nothing of that Store changed).
 * `never-refreshed` does only the Stores that have never had a successful refresh, waiting for a
 * run that is at one: the update scripts in deploy/ run it. A Store refreshed successfully in the
 * last 24 hours is refused, and the command says so (ADR-0010).
 *   npm run refresh:catalogue -- vomar
 *   npm run refresh:catalogue -- all
 *   npm run refresh:catalogue -- never-refreshed
 */
import { productionDeps } from '../config.ts';
import { recordByHand } from '../features/activity/installation-activity.ts';
import {
  CatalogueRefreshError,
  type FirstRefreshResult,
  refreshAllCatalogues,
  refreshByHand,
  refreshNeverRefreshed,
  RefreshedRecentlyError,
  RefreshRunningError,
} from '../features/catalogue/catalogue-refresh.ts';

const [store] = process.argv.slice(2);
const deps = productionDeps();

function report(result: FirstRefreshResult): void {
  if ('skipped' in result) console.log(`${result.store}: skipped: ${result.skipped}`);
  else if ('error' in result) {
    console.error(`${result.store}: refresh failed (${result.kind}), nothing changed: ${result.error}`);
    process.exitCode = 1;
  } else if ('byAnotherRun' in result) console.log(`${result.store}: ${result.listings} Listings, refreshed by another run`);
  else console.log(`${result.store}: ${result.listings} Listings, ${result.created} new, ${result.updated} updated`);
}

try {
  if (!store) throw new Error('Name the Store to refresh, or all, or never-refreshed: npm run refresh:catalogue -- all');
  // never-refreshed is the update scripts' own run, not an Owner's.
  if (store !== 'never-refreshed') recordByHand(deps, 'catalogue_refreshed', `started a Catalogue refresh of ${store === 'all' ? 'every Store' : store} by hand`);
  if (store === 'all') (await refreshAllCatalogues(deps, refreshByHand)).forEach(report);
  else if (store === 'never-refreshed') await refreshNeverRefreshed(deps, report);
  else report(await refreshByHand(deps, store));
} catch (error) {
  // Not a failure: the other run is doing it.
  if (error instanceof RefreshRunningError) console.log(`${store}: skipped: ${error.message}`);
  else if (error instanceof RefreshedRecentlyError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    const failed = error instanceof CatalogueRefreshError ? `${store}: refresh failed (${error.kind}), nothing changed: ` : '';
    console.error(failed + (error as Error).message);
    process.exitCode = 1;
  }
} finally {
  deps.db.close();
}
