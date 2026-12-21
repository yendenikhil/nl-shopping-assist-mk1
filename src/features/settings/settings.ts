/**
 * Settings (spec: Persistence, "Settings"): a Household's preferences (ADR-0011), edited on the settings
 * page. Each setting is declared once in `SETTING_DEFINITIONS` with its default and how to parse
 * a new value; the `settings` table only holds values that were changed. To add a setting,
 * add one entry there: no migration, no new route.
 */
import { transaction, type Database } from '../../db/database.ts';
import type { Clock } from '../../clock.ts';
import { recordActivity } from '../activity/activity.ts';
import { isStoreCode, STORE_CODES, type StoreCode } from '../../stores.ts';

interface SettingDefinition<T> {
  default: T;
  /** The value to store, or an error message when `value` is not acceptable. */
  parse(value: unknown): { ok: true; value: T } | { ok: false; error: string };
}

function wholeNumber(min: number, max: number, defaultValue: number): SettingDefinition<number> {
  return {
    default: defaultValue,
    parse: (value) =>
      Number.isInteger(value) && (value as number) >= min && (value as number) <= max
        ? { ok: true, value: value as number }
        : { ok: false, error: `must be a whole number from ${min} to ${max}` },
  };
}

/**
 * The Home branch (GLOSSARY) the shopper typed per Store, e.g. `{ dirk: '3026 Amsterdam Sierplein' }`.
 * A change replaces the whole map; a blank entry clears that Store.
 */
export type HomeBranches = Partial<Record<StoreCode, string>>;

const MAX_HOME_BRANCH_LENGTH = 100;

const homeBranches: SettingDefinition<HomeBranches> = {
  default: {},
  parse: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, error: 'must be an object of Store code to branch' };
    }
    const branches: HomeBranches = {};
    for (const [store, branch] of Object.entries(value)) {
      if (!isStoreCode(store)) return { ok: false, error: `has an unknown Store ${store}` };
      if (typeof branch !== 'string' || branch.trim().length > MAX_HOME_BRANCH_LENGTH) {
        return { ok: false, error: `for ${store} must be text of at most ${MAX_HOME_BRANCH_LENGTH} characters` };
      }
      if (branch.trim()) branches[store] = branch.trim();
    }
    return { ok: true, value: branches };
  },
};

/** A text setting that a blank value clears. `normalise` returns undefined for text it cannot accept. */
function optionalText(normalise: (text: string) => string | undefined, error: string): SettingDefinition<string> {
  return {
    default: '',
    parse: (value) => {
      const text = typeof value === 'string' ? value.trim() : undefined;
      const normalised = text === '' ? '' : text === undefined ? undefined : normalise(text);
      return normalised === undefined ? { ok: false, error } : { ok: true, value: normalised };
    },
  };
}

const MAX_NTFY_SERVER_URL_LENGTH = 200;

/** The ntfy server until an Owner chooses another. */
export const DEFAULT_NTFY_SERVER = 'https://ntfy.sh';

/**
 * The Installation's ntfy server (ADR-0013), without a trailing slash: `<server>/<topic>` is the topic's
 * address. Any http(s) address will do, private and Tailscale ones included: the Owner controls the
 * machine anyway. Blank is the default server.
 */
const ntfyServerUrl: SettingDefinition<string> = {
  default: DEFAULT_NTFY_SERVER,
  parse: (value) => {
    const text = typeof value === 'string' ? value.trim() : undefined;
    if (text === '') return { ok: true, value: DEFAULT_NTFY_SERVER };
    if (text !== undefined && text.length <= MAX_NTFY_SERVER_URL_LENGTH && URL.canParse(text)) {
      const url = new URL(text);
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !/[?#]/.test(text)) {
        return { ok: true, value: url.href.replace(/\/+$/, '') };
      }
    }
    return { ok: false, error: 'must be an http(s) address such as https://ntfy.sh, without a user name or query' };
  },
};

/** The Installation's ntfy server: the Owner's choice, or the default. */
export function getNtfyServer(db: Database): string {
  const row = db.prepare("SELECT value FROM installation_settings WHERE key = 'ntfyServer'").get();
  const parsed = row ? ntfyServerUrl.parse(JSON.parse(String(row.value))) : undefined;
  return parsed?.ok ? parsed.value : DEFAULT_NTFY_SERVER;
}

/** Sets the Installation's ntfy server (an Owner's right, checked by the caller). Throws InvalidSettingsError. */
export function setNtfyServer(db: Database, value: unknown): void {
  const parsed = ntfyServerUrl.parse(value);
  if (!parsed.ok) throw new InvalidSettingsError(`ntfyServerUrl ${parsed.error}`);
  db.prepare("INSERT INTO installation_settings (key, value) VALUES ('ntfyServer', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(
    JSON.stringify(parsed.value),
  );
}

/** Whether `value` is an acceptable ntfy server, before anything is changed. */
export function checkNtfyServer(value: unknown): void {
  const parsed = ntfyServerUrl.parse(value);
  if (!parsed.ok) throw new InvalidSettingsError(`ntfyServerUrl ${parsed.error}`);
}

/** ntfy's own rule for topic names. */
const ntfyTopic = optionalText(
  (text) => (/^[-_A-Za-z0-9]{1,64}$/.test(text) ? text : undefined),
  'must be at most 64 letters, digits, - or _',
);

export const SETTING_DEFINITIONS = {
  /** An Item only moves to another Store when that saves at least this many cents (€0.50). */
  moveThresholdCents: wholeNumber(0, 10_000, 50),
  /** The most Stores one Trip may use, Stores forced by Store brand items included. */
  storeCap: wholeNumber(1, STORE_CODES.length, 3),
  /** Shown to the shopper only: no Connector prices by branch yet (how-it-works, "Dirk Connector"). */
  homeBranches,
  /** The topic the push after the daily Offer fetch goes to, at the Installation's ntfy server. Off while blank. */
  ntfyTopic,
};

type Definitions = typeof SETTING_DEFINITIONS;
export type SettingKey = keyof Definitions;
/** What a Household sets. `ntfyServerUrl` is read-only here: the Installation's, which only an Owner changes. */
export type Settings = { [K in SettingKey]: Definitions[K]['default'] } & { ntfyServerUrl: string };

export class InvalidSettingsError extends Error {}

/** Every setting's current value: the stored one, or its default. */
export function getSettings(db: Database, household: number): Settings {
  const stored = new Map(
    (db.prepare('SELECT key, value FROM settings WHERE household_id = ?').all(household) as Array<{ key: string; value: string }>).map((row) => [
      row.key,
      JSON.parse(row.value) as unknown,
    ]),
  );
  const settings: Record<string, unknown> = { ntfyServerUrl: getNtfyServer(db) };
  for (const [key, definition] of Object.entries(SETTING_DEFINITIONS)) {
    const parsed = stored.has(key) ? definition.parse(stored.get(key)) : undefined;
    settings[key] = parsed?.ok ? parsed.value : definition.default;
  }
  return settings as Settings;
}

/**
 * Changes the settings named in `changes`; the others keep their value. All or nothing: an unknown
 * setting or an unacceptable value rejects the whole change.
 */
export function updateSettings(db: Database, clock: Clock, household: number, changes: Record<string, unknown>): Settings {
  const entries = Object.entries(changes);
  if (entries.length === 0) throw new InvalidSettingsError('Nothing to change');
  const parsed = entries.map(([key, value]) => {
    if (!isSettingKey(key)) throw new InvalidSettingsError(`Unknown setting ${key}`);
    const result = SETTING_DEFINITIONS[key].parse(value);
    if (!result.ok) throw new InvalidSettingsError(`${key} ${result.error}`);
    return [key, result.value] as const;
  });
  transaction(db, () => {
    const was = getSettings(db, household);
    const save = db.prepare(
      'INSERT INTO settings (household_id, key, value) VALUES (?, ?, ?) ON CONFLICT (household_id, key) DO UPDATE SET value = excluded.value',
    );
    for (const [key, value] of parsed) save.run(household, key, JSON.stringify(value));
    // The Activity entry (ADR-0016): the settings that now have another value, as they were before. Nothing changed, nothing written.
    const now = getSettings(db, household);
    const differing = parsed.filter(([key]) => JSON.stringify(was[key]) !== JSON.stringify(now[key])).map(([key]) => key);
    if (differing.length === 0) return;
    const what =
      differing.length > 1
        ? `changed ${differing.map((key) => LABELS[key].name).join(' and ')}`
        : `changed ${LABELS[differing[0]!]!.name} from ${LABELS[differing[0]!]!.show(was[differing[0]!]!)} to ${LABELS[differing[0]!]!.show(now[differing[0]!]!)}`;
    recordActivity(db, clock, {
      kind: 'settings_changed',
      what,
      changes: differing.map((key) => ({ type: 'setting', key, before: was[key], after: now[key] })),
      subjects: differing.map((key) => `setting:${key}`),
    });
  });
  return getSettings(db, household);
}

const euros = (cents: unknown) => `€${(Number(cents) / 100).toFixed(2)}`;
const text = (value: unknown) => (value === '' || value === undefined ? 'nothing' : String(value));

/** How a setting is named in the Activity, and how its value is told. */
const LABELS: Record<SettingKey, { name: string; show: (value: unknown) => string }> = {
  moveThresholdCents: { name: 'the move threshold', show: euros },
  storeCap: { name: 'the most Stores a Trip may use', show: String },
  homeBranches: { name: 'the Home branches', show: (value) => Object.entries(value as HomeBranches).map(([store, branch]) => `${store}: ${branch}`).join(', ') || 'nothing' },
  ntfyTopic: { name: 'the ntfy topic', show: text },
};

function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTING_DEFINITIONS, key);
}
