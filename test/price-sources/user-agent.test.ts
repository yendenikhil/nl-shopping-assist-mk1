import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { USER_AGENT } from '../../src/price-sources/user-agent.ts';

describe('USER_AGENT', () => {
  it('names the app, its package.json version and the repo', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(USER_AGENT).toBe(`shopping-assist-nl/${version} (+https://github.com/yendenikhil/shopping-assist-nl)`);
  });
});
