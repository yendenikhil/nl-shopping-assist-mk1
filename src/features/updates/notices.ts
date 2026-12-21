/**
 * The notices file (ADR-0015): `notices.json` at the root of `main`, read by every Installation.
 * It can only tell, or withdraw a Store it already knows. Text is plain text, links point only into
 * this repo, and a format number this code does not know makes the whole file ignored. Old versions
 * read the file for years, so the format may only grow.
 */
import { isStoreCode, type StoreCode } from '../../stores.ts';

export const NOTICES_FORMAT = 1;
export const REPO_URL = 'https://github.com/yendenikhil/nl-shopping-assist-mk1';

export interface BrokenNotice {
  text: string;
  /** The issue about it, in this repo. */
  issue: string;
  /** The version that fixes it, e.g. v1.0.2. */
  fixedIn?: string;
}

export interface WithdrawnNotice {
  text: string;
  /** The release notes that say why, in this repo. */
  releaseNotes: string;
}

export type StoreNotices = { broken?: BrokenNotice; withdrawn?: WithdrawnNotice };
export type Notices = Partial<Record<StoreCode, StoreNotices>>;

const MAX_TEXT_LENGTH = 300;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A link into this repo on github.com: https, no user name, port or surprises. */
function repoLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  const inRepo = url.pathname === '/yendenikhil/nl-shopping-assist-mk1' || url.pathname.startsWith('/yendenikhil/nl-shopping-assist-mk1/');
  return url.protocol === 'https:' && url.host === 'github.com' && !url.username && !url.password && inRepo && value === url.href ? value : undefined;
}

function plainText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_TEXT_LENGTH ? value.trim() : undefined;
}

function readBroken(value: unknown): BrokenNotice | undefined {
  if (!isObject(value)) return undefined;
  const text = plainText(value.text);
  const issue = repoLink(value.issue);
  if (!text || !issue) return undefined;
  if (value.fixedIn === undefined) return { text, issue };
  return typeof value.fixedIn === 'string' && /^v\d+\.\d+\.\d+$/.test(value.fixedIn) ? { text, issue, fixedIn: value.fixedIn } : undefined;
}

function readWithdrawn(value: unknown): WithdrawnNotice | undefined {
  if (!isObject(value)) return undefined;
  const text = plainText(value.text);
  const releaseNotes = repoLink(value.releaseNotes);
  return text && releaseNotes ? { text, releaseNotes } : undefined;
}

export interface ParsedNotices {
  /** Undefined when the file is not one this code understands at all. */
  notices?: Notices;
  /** What is wrong with the file: what CI refuses. The app itself drops those parts and goes on. */
  problems: string[];
}

/**
 * Reads the file. A format number other than ours (or none) leaves `notices` undefined. A bad
 * entry is dropped and named in `problems` (CI fails on any);
 */
export function parseNotices(raw: unknown): ParsedNotices {
  if (!isObject(raw) || raw.format !== NOTICES_FORMAT || !isObject(raw.stores)) {
    return { problems: ['the file is not an object with "format": 1 and "stores"'] };
  }
  const problems: string[] = [];
  const notices: Notices = {};
  for (const [store, entry] of Object.entries(raw.stores)) {
    if (!isStoreCode(store)) {
      problems.push(`${store} is not a Store this code knows`);
      continue;
    }
    if (!isObject(entry)) {
      problems.push(`${store}: must be an object`);
      continue;
    }
    const kept: StoreNotices = {};
    for (const [kind, value] of Object.entries(entry)) {
      if (kind === 'broken') {
        const broken = readBroken(value);
        if (broken) kept.broken = broken;
        else problems.push(`${store}.broken needs text, an issue link into this repo and optionally fixedIn as vX.Y.Z`);
      } else if (kind === 'withdrawn') {
        const withdrawn = readWithdrawn(value);
        if (withdrawn) kept.withdrawn = withdrawn;
        else problems.push(`${store}.withdrawn needs text and a releaseNotes link into this repo`);
      } else {
        problems.push(`${store}.${kind} is not a kind of notice`);
      }
    }
    if (kept.broken || kept.withdrawn) notices[store] = kept;
  }
  return { notices, problems };
}
