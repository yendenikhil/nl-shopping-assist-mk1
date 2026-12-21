/**
 * The daily health check: every Connector makes its one cheap real request (`healthCheck`), so a
 * changed or blocked Store API is noticed before a shopping day. A failure sets the Store's
 * "Connector broken" status and a success clears it. The Connectors are checked one after another,
 * `HEALTH_CHECK_STAGGER_MS` apart, so the Stores are not all contacted at once.
 * Run daily by `npm run check:connectors` (see how-it-works).
 */
import type { AppDeps } from '../../deps.ts';
import type { HealthStatus } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
import { askedConnectors } from '../stores/chosen-stores.ts';
import { markConnectorBroken, markConnectorWorking } from './connector-status.ts';

export const HEALTH_CHECK_STAGGER_MS = 30_000;

export type ConnectorHealth = { store: StoreCode } & HealthStatus;

export async function checkConnectorHealth(deps: AppDeps): Promise<ConnectorHealth[]> {
  const { db, clock, sleep = wait } = deps;
  const results: ConnectorHealth[] = [];
  for (const connector of askedConnectors(deps)) {
    if (results.length > 0) await sleep(HEALTH_CHECK_STAGGER_MS);
    const health = await connector
      .healthCheck()
      .catch((error: Error): HealthStatus => ({ ok: false, error: error.message }));
    if (health.ok) markConnectorWorking(db, connector.store);
    else markConnectorBroken(db, connector.store, health.error, clock.now());
    results.push({ store: connector.store, ...health });
  }
  return results;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
