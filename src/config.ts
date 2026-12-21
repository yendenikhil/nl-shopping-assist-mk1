import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { systemClock } from './clock.ts';
import { openDatabase } from './db/database.ts';
import type { AppDeps } from './deps.ts';
import { PoliteHttp, type PoliteHttpOptions } from './price-sources/polite-http.ts';
import { RequestLedger } from './price-sources/request-ledger.ts';
import type { StoreCode } from './stores.ts';
import { AhConnector, AH_TIMEOUT_MS } from './price-sources/ah/ah-connector.ts';
import { DirkConnector } from './price-sources/dirk/dirk-connector.ts';
import { JumboConnector } from './price-sources/jumbo/jumbo-connector.ts';
import { VomarConnector } from './price-sources/vomar/vomar-connector.ts';

/** Settings from the environment, with defaults that suit the Pi and local development. */
export const config = {
  port: Number(process.env.PORT ?? 3000),
  /** 0.0.0.0 so phones on the Tailscale network can reach it (ADR-0003). */
  host: process.env.HOST ?? '0.0.0.0',
  databasePath: process.env.DATABASE_PATH ?? 'data/shopping.db',
};

/** The real dependencies: on-disk SQLite, the system clock and the live price sources. */
export function productionDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  mkdirSync(dirname(config.databasePath), { recursive: true });
  const db = openDatabase(config.databasePath);
  // Every Connector asks through the database's ledger: the server, the scheduler's jobs and the
  // commands share the 1 s pace and the 2,000 requests a day per Store (ADR-0010).
  const http = (store: StoreCode, options: PoliteHttpOptions = {}) =>
    new PoliteHttp({ ...options, ledger: new RequestLedger(db, store, { clock: systemClock }) });
  return {
    db,
    clock: systemClock,
    priceSources: {
      connectors: [
        new AhConnector({ http: http('ah', { timeoutMs: AH_TIMEOUT_MS }) }),
        new JumboConnector({ http: http('jumbo') }),
        new DirkConnector({ http: http('dirk') }),
        new VomarConnector({ http: http('vomar') }),
      ],
    },
    ...overrides,
  };
}
