import type { Clock } from './clock.ts';
import type { Database } from './db/database.ts';
import type { PriceSources } from './price-sources/price-source.ts';

/**
 * Everything a feature may depend on, built once in src/server.ts (real) or
 * test/support/test-app.ts (fresh in-memory DB, fake price sources, FakeClock).
 */
export interface AppDeps {
  db: Database;
  clock: Clock;
  priceSources: PriceSources;
  /** The Household requests are for (default: Household 1, until people sign in). Tests give each Household its own app over one database. */
  householdId?: number;
  /** How long the Price checks of Validation and the Trip wait for each Store (default: PRICE_CHECK_TIMEOUT_MS). */
  priceCheckTimeoutMs?: number;
  /** The setup code of this start, while no Owner exists (written to the log by src/server.ts). */
  setupCode?: string;
  /** How the health check waits between Connectors (default: a real timer). */
  sleep?: (ms: number) => Promise<void>;
}
