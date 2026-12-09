import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.ts';

const names = readdirSync(new URL('../migrations/', import.meta.url)).filter((file) => file.endsWith('.sql'));

// Applied migrations are recorded by file name, so a merged file must never be renamed (see
// "Migrations" in README.md): some merged names are dated after the day they were written, and a
// few share a timestamp, which is fine because the whole name is the key.
it('names every migration YYYYMMDDHHMM_<slug>.sql, with a plausible date and a unique name', () => {
  for (const name of names) {
    const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})_[a-z0-9-]+\.sql$/.exec(name);
    expect(match, name).not.toBeNull();
    const [, , month, day, hour, minute] = match!.map(Number);
    expect(month, name).toBeGreaterThanOrEqual(1);
    expect(month, name).toBeLessThanOrEqual(12);
    expect(day, name).toBeGreaterThanOrEqual(1);
    expect(day, name).toBeLessThanOrEqual(31);
    expect(hour, name).toBeLessThan(24);
    expect(minute, name).toBeLessThan(60);
  }
  expect(new Set(names).size).toBe(names.length);
});

it('records every migration by name once applied, so renaming a merged file would run it again', () => {
  const db = openDatabase(':memory:');
  const recorded = (db.prepare('SELECT name FROM schema_migrations ORDER BY name').all() as Array<{ name: string }>).map(
    (row) => row.name,
  );
  expect(recorded).toEqual([...names].sort());
});
