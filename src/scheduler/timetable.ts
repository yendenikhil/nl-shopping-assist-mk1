/**
 * An installation's own times (#121, ADR-0010): drawn once at random and kept, so that the
 * installations do not all ask the Stores at the same moment. There is no setting for them. The
 * daily health check and Offer fetch fall between 06:00 and 09:00, the health check first; the
 * weekly Catalogue refresh starts on one night of the week between 00:00 and 05:00. All times are
 * Europe/Amsterdam, HH:MM.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export interface Timetable {
  healthCheckAt: string;
  offersAt: string;
  /** The daily update check (#140, ADR-0015), also between 06:00 and 09:00. */
  updateCheckAt: string;
  /** The night the weekly refresh starts on, as Date.getUTCDay counts (0 is Sunday). */
  refreshWeekday: number;
  refreshAt: string;
}

const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A whole number from `from` up to, not including, `to`. */
const between = (random: () => number, from: number, to: number): number => from + Math.floor(random() * (to - from));

/** Draws a new timetable. `random` gives numbers in [0, 1), like Math.random. */
export function drawTimetable(random: () => number = Math.random): Timetable {
  const healthCheck = between(random, 6 * 60, 9 * 60 - 1);
  const offers = between(random, healthCheck + 1, 9 * 60);
  return {
    healthCheckAt: hhmm(healthCheck),
    offersAt: hhmm(offers),
    refreshWeekday: between(random, 0, 7),
    refreshAt: hhmm(between(random, 0, 5 * 60)),
    updateCheckAt: hhmm(between(random, 6 * 60, 9 * 60)),
  };
}

const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

function isTimetable(value: unknown): value is Omit<Timetable, 'updateCheckAt'> & Partial<Pick<Timetable, 'updateCheckAt'>> {
  const t = value as Partial<Timetable> | null;
  return (
    !!t &&
    isTime(t.healthCheckAt) &&
    isTime(t.offersAt) &&
    isTime(t.refreshAt) &&
    Number.isInteger(t.refreshWeekday) &&
    t.refreshWeekday! >= 0 &&
    t.refreshWeekday! <= 6
  );
}

/** The kept timetable in `path`; drawn and kept there the first time (or if the file is unreadable). */
export function loadTimetable(path: string, random: () => number = Math.random): Timetable {
  if (existsSync(path)) {
    try {
      const kept: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (isTimetable(kept)) {
        if (isTime(kept.updateCheckAt)) return kept as Timetable;
        // Kept before the update check existed: its other times stay, and its own is drawn and kept.
        const completed = { ...kept, updateCheckAt: drawTimetable(random).updateCheckAt };
        writeFileSync(path, JSON.stringify(completed, null, 2));
        return completed;
      }
    } catch {
      // Drawn again below.
    }
  }
  const drawn = drawTimetable(random);
  writeFileSync(path, JSON.stringify(drawn, null, 2));
  return drawn;
}
