import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The CSP has no img-src (default-src 'self'), so a data: URL in the frontend is blocked (#137).
describe('frontend files', () => {
  const files = readdirSync('public').filter((f) => /\.(css|html|js)$/.test(f));
  it('find the public files', () => expect(files.length).toBeGreaterThan(10));
  for (const file of files) {
    it(`${file} uses no data: URL`, () => {
      expect(readFileSync(`public/${file}`, 'utf8')).not.toMatch(/data:[a-z]+\/[a-z+.-]+[;,]/i);
    });
  }
});
