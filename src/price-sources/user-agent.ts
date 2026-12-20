import { readFileSync } from 'node:fs';

/** The one User-Agent every Connector sends (ADR-0009): the app, its version, the repo. */
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

export const USER_AGENT = `shopping-assist-nl/${version} (+https://github.com/yendenikhil/shopping-assist-nl)`;
