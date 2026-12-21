/**
 * The setup code (ADR-0012): proves whoever opens the setup page of a fresh Installation can read
 * its container log. 128 bits, new at every start, written to the log in groups until an Owner exists.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '../../db/database.ts';
import { ownerExists } from './members.ts';

// Crockford's base32: no I, L, O or U, so a code read off a screen is hard to mistype.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new code: 26 characters (128 bits and two spare), in groups of four: `0123-4567-…-RS`. */
export function newSetupCode(): string {
  let bits = 0n;
  for (const byte of randomBytes(16)) bits = (bits << 8n) | BigInt(byte);
  bits <<= 2n; // 130 bits make 26 characters
  let text = '';
  for (let i = 0; i < 26; i++) text = ALPHABET[Number(bits & 31n)] + text, (bits >>= 5n);
  return text.match(/.{1,4}/g)!.join('-');
}

/** What was typed, as the code it means: no spaces or dashes, any case, the look-alikes read as their digits. */
const normalise = (typed: string) =>
  typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

export function codeMatches(typed: unknown, code: string | undefined): boolean {
  if (typeof typed !== 'string' || code === undefined) return false;
  const a = Buffer.from(normalise(typed));
  const b = Buffer.from(normalise(code));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** At a start: while no Owner exists, makes a code and writes it to the log; returns it, else undefined. */
export function announceSetupCode(db: Database, log: (line: string) => void = console.log): string | undefined {
  if (ownerExists(db)) return undefined;
  const code = newSetupCode();
  log(`Setup code: ${code}`);
  log('Open the app in a browser and enter this code to make the first Owner. It is new at every start and goes away once an Owner exists.');
  return code;
}
