import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { systemClock } from './clock.ts';
import { openDatabase } from './db/database.ts';
import type { AppDeps } from './deps.ts';
import { AhConnector } from './price-sources/ah/ah-connector.ts';
import { CheckjebonPriceSource } from './price-sources/checkjebon/checkjebon-price-source.ts';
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
  return {
    db: openDatabase(config.databasePath),
    clock: systemClock,
    priceSources: {
      baseline: new CheckjebonPriceSource(),
      connectors: [new AhConnector(), new JumboConnector(), new DirkConnector(), new VomarConnector()],
    },
    ...overrides,
  };
}
