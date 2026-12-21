/**
 * Passwords (ADR-0012): 15 to 256 characters with no other rule, hashed with Argon2id. The
 * parameters are stored in each hash (the standard `$argon2id$v=19$m=…,t=…,p=…$salt$hash` form),
 * so they can be raised later and old hashes still verify.
 */
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const MIN_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_LENGTH = 256;

// OWASP's Argon2id minimum: 19 MiB, 2 passes, 1 lane.
const PARAMETERS = { memory: 19456, passes: 2, parallelism: 1 };
const TAG_LENGTH = 32;

const argon2Async = promisify(argon2);

/** Whether the password is of an allowed length, counting characters as a person does. */
export function isAllowedPassword(password: unknown): password is string {
  if (typeof password !== 'string') return false;
  const length = [...password.normalize('NFKC')].length;
  return length >= MIN_PASSWORD_LENGTH && length <= MAX_PASSWORD_LENGTH;
}

const compute = async (password: string, salt: Buffer, p: typeof PARAMETERS, tagLength: number): Promise<Buffer> =>
  Buffer.from(await argon2Async('argon2id', { message: password.normalize('NFKC'), nonce: salt, tagLength, ...p }));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await compute(password, salt, PARAMETERS, TAG_LENGTH);
  const { memory, passes, parallelism } = PARAMETERS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(stored);
  if (!match) return false;
  const salt = Buffer.from(match[4]!, 'base64url');
  const expected = Buffer.from(match[5]!, 'base64url');
  const actual = await compute(password, salt, { memory: Number(match[1]), passes: Number(match[2]), parallelism: Number(match[3]) }, expected.length);
  return timingSafeEqual(actual, expected);
}
