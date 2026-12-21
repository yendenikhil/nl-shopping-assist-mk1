import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseNotices } from '../../../src/features/updates/notices.ts';

// ADR-0015: notices.json at the root of main. Old versions read it for years, so the format number
// only grows, and a file the app does not understand is ignored.

const REPO = 'https://github.com/yendenikhil/nl-shopping-assist-mk1';
const broken = { text: 'Prices fail since 3 Dec.', issue: `${REPO}/issues/150`, fixedIn: 'v1.0.2' };
const withdrawn = { text: 'Vomar objected.', releaseNotes: `${REPO}/releases/tag/v1.1.0` };

describe('notices.json in the repo', () => {
  it('is valid, so every pull request is checked by CI (npm run check)', () => {
    const raw: unknown = JSON.parse(readFileSync(new URL('../../../notices.json', import.meta.url), 'utf8'));
    const result = parseNotices(raw);
    expect(result.problems).toEqual([]);
    expect(result.notices).toBeDefined();
  });
});

describe('parseNotices', () => {
  it('reads a broken and a withdrawn notice per Store', () => {
    const { notices, problems } = parseNotices({ format: 1, stores: { dirk: { broken }, vomar: { withdrawn } } });
    expect(problems).toEqual([]);
    expect(notices).toEqual({ dirk: { broken }, vomar: { withdrawn } });
  });

  it('ignores the whole file when the format number is not one it knows', () => {
    expect(parseNotices({ format: 2, stores: { dirk: { broken } } }).notices).toBeUndefined();
    expect(parseNotices({ stores: {} }).notices).toBeUndefined();
    expect(parseNotices('nonsense').notices).toBeUndefined();
  });

  it.each([
    ['a link outside this repo', { broken: { ...broken, issue: 'https://evil.example/issues/1' } }],
    ['a link into another repo', { broken: { ...broken, issue: 'https://github.com/someone/else/issues/1' } }],
    ['a link that only starts like this repo', { broken: { ...broken, issue: `${REPO}-evil/issues/1` } }],
    ['a link with a user name', { broken: { ...broken, issue: 'https://x@github.com/yendenikhil/nl-shopping-assist-mk1/issues/1' } }],
    ['text that is not text', { broken: { ...broken, text: 5 } }],
    ['empty text', { broken: { ...broken, text: ' ' } }],
    ['a fix that is not a version', { broken: { ...broken, fixedIn: 'soon' } }],
    ['a withdrawn notice without release notes', { withdrawn: { text: 'x' } }],
  ])('drops a notice with %s, and the file is not valid for CI', (_, entry) => {
    const raw = { format: 1, stores: { dirk: entry } };
    expect(parseNotices(raw).notices).toEqual({});
    expect(parseNotices(raw).problems.length).toBeGreaterThan(0);
  });

  it('keeps the other notices when one is bad', () => {
    const { notices } = parseNotices({ format: 1, stores: { dirk: { broken: { ...broken, text: 5 } }, vomar: { withdrawn } } });
    expect(notices).toEqual({ vomar: { withdrawn } });
  });

  it('skips a Store this code does not know, but CI refuses it', () => {
    const raw = { format: 1, stores: { aldi: { broken } } };
    expect(parseNotices(raw).notices).toEqual({});
    expect(parseNotices(raw).problems).toEqual([expect.stringContaining('aldi')]);
  });

  it('keeps the text as plain text, with no markup interpreted', () => {
    const { notices } = parseNotices({ format: 1, stores: { dirk: { broken: { ...broken, text: '<b>hi</b>' } } } });
    expect(notices?.dirk?.broken?.text).toBe('<b>hi</b>');
  });
});
