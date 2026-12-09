/**
 * Imports the Baseline catalogue into the database once and exits.
 *   npm run import:baseline                       # download the live Checkjebon dataset
 *   npm run import:baseline -- --recording <file> # offline, from a recorded dataset
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { productionDeps } from '../config.ts';
import { importBaselineCatalogue } from '../features/catalogue/baseline-import.ts';
import { CheckjebonPriceSource } from '../price-sources/checkjebon/checkjebon-price-source.ts';

const { values } = parseArgs({ options: { recording: { type: 'string' } } });
const recording = values.recording;

const deps = productionDeps(
  recording
    ? {
        priceSources: {
          baseline: new CheckjebonPriceSource({ download: () => readFile(recording, 'utf8') }),
          connectors: [],
        },
      }
    : {},
);

try {
  const result = await importBaselineCatalogue(deps);
  console.log(`Baseline catalogue imported: ${result.listings} Listings (${result.created} new, ${result.updated} updated)`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  deps.db.close();
}
