/**
 * Runs the daily Offer fetch once and exits: every Connector refreshes the household's Listings
 * (prices into Price history, running Offers). Exits with code 1 if a Connector failed on the
 * network, which is worth retrying; a block or any other failure is reported but not retried.
 * `--retry` asks only the Stores that failed on the network earlier the same day (the scheduler's retry).
 *   npm run fetch:offers
 */
import { productionDeps } from '../config.ts';
import { recordByHand } from '../features/activity/installation-activity.ts';
import { fetchOffersDaily } from '../features/offers/offer-fetch.ts';

const deps = productionDeps();

try {
  recordByHand(deps, 'offers_fetched', 'started an Offer fetch by hand');
  const { connectors, households } = await fetchOffersDaily(deps, { retry: process.argv.includes('--retry') });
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
  if (connectors.some((result) => !result.ok && result.kind === 'network')) process.exitCode = 1;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
