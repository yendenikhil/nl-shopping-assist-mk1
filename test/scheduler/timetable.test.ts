import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { drawTimetable, loadTimetable } from '../../src/scheduler/timetable.ts';

// An installation's own times (#121, ADR-0010): drawn once at random, then kept.

/** A seeded draw (mulberry32), so the tests are repeatable. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Timetable', () => {
  it('puts the health check before the Offer fetch, both between 06:00 and 09:00', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { healthCheckAt, offersAt } = drawTimetable(seeded(seed));
      expect(healthCheckAt >= '06:00' && healthCheckAt < offersAt && offersAt < '09:00').toBe(true);
    }
  });

  it('puts the update check between 06:00 and 09:00 too (#140)', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { updateCheckAt } = drawTimetable(seeded(seed));
      expect(updateCheckAt >= '06:00' && updateCheckAt < '09:00').toBe(true);
    }
  });

  it('starts the weekly refresh on one night of the week between 00:00 and 05:00', () => {
    const weekdays = new Set<number>();
    for (let seed = 1; seed <= 500; seed++) {
      const { refreshWeekday, refreshAt } = drawTimetable(seeded(seed));
      weekdays.add(refreshWeekday);
      expect(refreshAt >= '00:00' && refreshAt < '05:00').toBe(true);
      expect(Number.isInteger(refreshWeekday) && refreshWeekday >= 0 && refreshWeekday <= 6).toBe(true);
    }
    expect(weekdays.size).toBe(7);
  });

  it('differs between installations', () => {
    expect(drawTimetable(seeded(1))).not.toEqual(drawTimetable(seeded(2)));
  });

  describe('kept', () => {
    const dirs: string[] = [];
    const file = () => {
      const dir = mkdtempSync(join(tmpdir(), 'timetable-'));
      dirs.push(dir);
      return join(dir, 'timetable.json');
    };
    afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

    it('across restarts: the times drawn the first time are the times after', () => {
      const path = file();
      const first = loadTimetable(path, seeded(1));

      expect(loadTimetable(path, seeded(2))).toEqual(first);
    });

    it('keeps the times of an installation from before the update check, and draws only that one', () => {
      const path = file();
      const first = loadTimetable(path, seeded(1));
      const { updateCheckAt: _, ...before } = first;
      writeFileSync(path, JSON.stringify(before));

      const after = loadTimetable(path, seeded(2));

      expect(after).toEqual({ ...first, updateCheckAt: after.updateCheckAt });
      expect(after.updateCheckAt >= '06:00' && after.updateCheckAt < '09:00').toBe(true);
      expect(loadTimetable(path, seeded(3))).toEqual(after);
    });

    it('draws again when the kept times are unreadable', () => {
      const path = file();
      loadTimetable(path, seeded(1));
      writeFileSync(path, 'not json');

      expect(loadTimetable(path, seeded(2))).toEqual(drawTimetable(seeded(2)));
    });
  });
});
