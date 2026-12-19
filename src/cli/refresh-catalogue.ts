/**
 * Refreshes one Store's Catalogue, or every Store's, from the Store itself and exits. Prints the
 * counts per Store, or why one failed (then with code 1, and nothing of that Store changed).
 *   npm run refresh:catalogue -- vomar
 *   npm run refresh:catalogue -- all
 */
import { productionDeps } from '../config.ts';
import {
  CatalogueRefreshError,
  refreshAllCatalogues,
  refreshCatalogue,
  type StoreRefreshResult,
} from '../features/catalogue/catalogue-refresh.ts';

const [store] = process.argv.slice(2);
const deps = productionDeps();

function report(result: StoreRefreshResult): void {
  if ('skipped' in result) console.log(`${result.store}: skipped: ${result.skipped}`);
  else if ('error' in result) {
    console.error(`${result.store}: refresh failed (${result.kind}), nothing changed: ${result.error}`);
    process.exitCode = 1;
  } else console.log(`${result.store}: ${result.listings} Listings, ${result.created} new, ${result.updated} updated`);
}

try {
  if (!store) throw new Error('Name the Store to refresh, or all: npm run refresh:catalogue -- all');
  if (store === 'all') (await refreshAllCatalogues(deps)).forEach(report);
  else report(await refreshCatalogue(deps, store));
} catch (error) {
  const failed = error instanceof CatalogueRefreshError ? `${store}: refresh failed (${error.kind}), nothing changed: ` : '';
  console.error(failed + (error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
