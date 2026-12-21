/**
 * Runs the daily Offer fetch once and exits: every Connector refreshes the household's Listings
 * (prices into Price history, running Offers). Exits with code 1 if any Connector failed.
 *   npm run fetch:offers
 */
import { productionDeps } from '../config.ts';
import { fetchOffersDaily } from '../features/offers/offer-fetch.ts';

const deps = productionDeps();

try {
  const { connectors, households } = await fetchOffersDaily(deps);
  for (const result of connectors) {
    if (result.ok) console.log(`${result.store}: ${result.listings} Listings, ${result.offers} Offers`);
    else console.error(`${result.store}: failed: ${result.error}`);
  }
  for (const { householdId, watchedOnOffer, push } of households) {
    const who = households.length > 1 ? `Household ${householdId}: ` : '';
    console.log(`${who}${watchedOnOffer.length} Watched Products on Offer`);
    // A failed push does not fail the run: the next one sends those Offers.
    if (push.status === 'sent') console.log(`${who}Pushed ${push.products} to ntfy`);
    if (push.status === 'failed') console.error(`${who}Push failed, will retry on the next run: ${push.error}`);
  }
  if (connectors.some((result) => !result.ok)) process.exitCode = 1;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
