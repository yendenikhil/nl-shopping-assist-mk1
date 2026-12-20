import { readFileSync } from 'node:fs';

/** The one User-Agent every Connector sends (ADR-0009): the app, its version, the repo. */
const { version: VERSION_FROM_PACKAGE } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

/** This app's version, from package.json. */
export const VERSION = VERSION_FROM_PACKAGE;

export const USER_AGENT = `shopping-assist-nl/${VERSION} (+https://github.com/yendenikhil/shopping-assist-nl)`;
