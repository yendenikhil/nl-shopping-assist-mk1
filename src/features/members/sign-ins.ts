/**
 * Sign-ins (ADR-0012): a row holding a hash of a random token, whose cookie `nlsa_session` is
 * HttpOnly, SameSite=Lax and lasts 400 days.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Database } from '../../db/database.ts';

export const SESSION_COOKIE = 'nlsa_session';
const COOKIE_DAYS = 400;
const UNUSED_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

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

/**
 * Whether the request came over HTTPS: its own address says so, or `X-Forwarded-Proto` does (ADR-0013).
 * No other proxy header is read, and nothing is set: faking it only breaks the faker's own sign-in.
 */
const cameOverHttps = (c: Context): boolean =>
  new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';

/** Puts the token in the cookie. It is `Secure` only when the request came over HTTPS, so plain HTTP at home works. */
export function setSessionCookie(c: Context, token: string): void {
  const secure = cameOverHttps(c);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: COOKIE_DAYS * 24 * 60 * 60,
    path: '/',
    secure,
  });
}

export interface SignedIn {
  member: number;
  household: number;
}

/**
 * The Member behind the request's cookie, or undefined for none, an unknown token, a sign-in unused
 * for 180 days (which ends) or a Member who has been removed. A sign-in in use is renewed: its
 * last use moves to now and the cookie is set again for 400 days.
 */
export function signedInMember(db: Database, c: Context, now: Date): SignedIn | undefined {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return undefined;
  const row = db
    .prepare('SELECT s.id, s.last_used_at, m.id AS member, m.household_id FROM sign_ins s JOIN members m ON m.id = s.member_id WHERE s.token_hash = ?')
    .get(hashToken(token));
  if (!row) return undefined;
  if (now.getTime() - new Date(String(row.last_used_at)).getTime() > UNUSED_DAYS * DAY_MS) {
    db.prepare('DELETE FROM sign_ins WHERE id = ?').run(Number(row.id));
    return undefined;
  }
  db.prepare('UPDATE sign_ins SET last_used_at = ? WHERE id = ?').run(now.toISOString(), Number(row.id));
  setSessionCookie(c, token);
  return { member: Number(row.member), household: Number(row.household_id) };
}

/** Ends the sign-in of the request's cookie, and the cookie. */
export function endSignIn(db: Database, c: Context): void {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) db.prepare('DELETE FROM sign_ins WHERE token_hash = ?').run(hashToken(token));
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

/** Ends every sign-in of the Member but the request's own (after a password change or reset). */
export function endOtherSignIns(db: Database, c: Context, member: number): void {
  const token = getCookie(c, SESSION_COOKIE);
  db.prepare('DELETE FROM sign_ins WHERE member_id = ? AND token_hash IS NOT ?').run(member, token ? hashToken(token) : null);
}
