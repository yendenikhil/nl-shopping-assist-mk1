/**
 * Refreshes one Store's Catalogue from the Store itself and exits, printing the counts, or why it
 * failed (then with code 1, and nothing changed).
 *   npm run refresh:catalogue -- vomar
 */
import { productionDeps } from '../config.ts';
import { CatalogueRefreshError, refreshCatalogue } from '../features/catalogue/catalogue-refresh.ts';

const [store] = process.argv.slice(2);
const deps = productionDeps();

try {
  if (!store) throw new Error('Name the Store to refresh: npm run refresh:catalogue -- vomar');
  const { listings, created, updated } = await refreshCatalogue(deps, store);
  console.log(`${store}: ${listings} Listings, ${created} new, ${updated} updated`);
} catch (error) {
  const failed = error instanceof CatalogueRefreshError ? `${store}: refresh failed (${error.kind}), nothing changed: ` : '';
  console.error(failed + (error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
