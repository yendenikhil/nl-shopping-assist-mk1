// The real wiring, constructed only: no request is made and the database is in memory.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';

const PRICE_SOURCES = new URL('../src/price-sources/', import.meta.url);

/** The class name of every Connector in src/price-sources/<store>/<store>-connector.ts. */
async function implementedConnectors(): Promise<string[]> {
  const files = readdirSync(fileURLToPath(PRICE_SOURCES), { recursive: true, encoding: 'utf8' });
  const modules = await Promise.all(
    files.filter((file) => file.endsWith('-connector.ts')).map((file) => import(new URL(file, PRICE_SOURCES).href)),
  );
  return modules.flatMap((module) => Object.keys(module).filter((name) => name.endsWith('Connector')));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it('wires every implemented Connector into productionDeps()', async () => {
  vi.stubEnv('DATABASE_PATH', ':memory:');
  const { productionDeps } = await import('../src/config.ts');

  const deps = productionDeps();
  const wired = deps.priceSources.connectors.map((connector) => connector.constructor.name);
  deps.db.close();

  const implemented = await implementedConnectors();
  expect(implemented).toEqual(expect.arrayContaining(['AhConnector', 'DirkConnector']));
  expect(wired.sort()).toEqual(implemented.sort());
  // Lidl left the app, so nothing is wired that would ask it.
  expect(wired).not.toContain('LidlConnector');
});
