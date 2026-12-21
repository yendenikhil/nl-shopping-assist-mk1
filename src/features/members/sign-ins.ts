/**
 * Sign-ins (ADR-0012): a row holding a hash of a random token, whose cookie `nlsa_session` is
 * HttpOnly, SameSite=Lax and lasts 400 days.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { setCookie } from 'hono/cookie';
import type { Database } from '../../db/database.ts';

export const SESSION_COOKIE = 'nlsa_session';
const COOKIE_DAYS = 400;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Signs the Member in: stores the hash of a new random token and returns the token for the cookie. */
export function startSignIn(db: Database, member: number, now: Date): string {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sign_ins (member_id, token_hash, created_at, last_used_at) VALUES (?, ?, ?, ?)').run(
    member,
    hashToken(token),
    now.toISOString(),
    now.toISOString(),
  );
  return token;
}

/** Puts the token in the cookie. It is `Secure` only when the request came over HTTPS, so plain HTTP at home works. */
export function setSessionCookie(c: Context, token: string): void {
  const secure = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: COOKIE_DAYS * 24 * 60 * 60,
    path: '/',
    secure,
  });
}
