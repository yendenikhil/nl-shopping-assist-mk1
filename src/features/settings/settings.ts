/**
 * Settings (spec: Persistence, "Settings"): a Household's preferences (ADR-0011), edited on the settings
 * page. Each setting is declared once in `SETTING_DEFINITIONS` with its default and how to parse
 * a new value; the `settings` table only holds values that were changed. To add a setting,
 * add one entry there: no migration, no new route.
 */
import { transaction, type Database } from '../../db/database.ts';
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

/** The ntfy server to publish to, without a trailing slash: `<server>/<topic>` is the topic's address. */
const ntfyServerUrl = optionalText((text) => {
  if (text.length > MAX_NTFY_SERVER_URL_LENGTH || !URL.canParse(text)) return undefined;
  const url = new URL(text);
  const plain = ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !/[?#]/.test(text);
  return plain ? url.href.replace(/\/+$/, '') : undefined;
}, 'must be an http(s) address such as https://ntfy.sh, without a user name or query');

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
  /** Where the push after the daily Offer fetch goes. Off while either of the two is blank. */
  ntfyServerUrl,
  ntfyTopic,
};

type Definitions = typeof SETTING_DEFINITIONS;
export type SettingKey = keyof Definitions;
export type Settings = { [K in SettingKey]: Definitions[K]['default'] };

export class InvalidSettingsError extends Error {}

/** Every setting's current value: the stored one, or its default. */
export function getSettings(db: Database, household: number): Settings {
  const stored = new Map(
    (db.prepare('SELECT key, value FROM settings WHERE household_id = ?').all(household) as Array<{ key: string; value: string }>).map((row) => [
      row.key,
      JSON.parse(row.value) as unknown,
    ]),
  );
  const settings: Record<string, unknown> = {};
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
export function updateSettings(db: Database, household: number, changes: Record<string, unknown>): Settings {
  const entries = Object.entries(changes);
  if (entries.length === 0) throw new InvalidSettingsError('Nothing to change');
  const parsed = entries.map(([key, value]) => {
    if (!isSettingKey(key)) throw new InvalidSettingsError(`Unknown setting ${key}`);
    const result = SETTING_DEFINITIONS[key].parse(value);
    if (!result.ok) throw new InvalidSettingsError(`${key} ${result.error}`);
    return [key, result.value] as const;
  });
  transaction(db, () => {
    const save = db.prepare(
      'INSERT INTO settings (household_id, key, value) VALUES (?, ?, ?) ON CONFLICT (household_id, key) DO UPDATE SET value = excluded.value',
    );
    for (const [key, value] of parsed) save.run(household, key, JSON.stringify(value));
  });
  return getSettings(db, household);
}

function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTING_DEFINITIONS, key);
}
