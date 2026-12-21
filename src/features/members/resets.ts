/**
 * Reset links (GLOSSARY: Reset link; ADR-0012, #136): a forgotten password is replaced through a
 * link usable once, for 24 hours, made by an Owner, or for an Owner by a command in the container.
 * The token is 256 random bits; only its hash is stored.
 */
import { createHash, randomBytes } from 'node:crypto';
import { type Database, transaction } from '../../db/database.ts';
import { recordInstallation } from '../activity/installation-activity.ts';

const HOURS = 24;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export interface ResetLink {
  /** The page's path with the token in its fragment, which a browser never sends to a server or proxy. */
  path: string;
  expiresAt: string;
}

/** Makes a reset link for the Member by name (any case), replacing their earlier unused ones; undefined for an unknown name. */
export function makeResetLink(db: Database, name: string, now: Date): ResetLink | undefined {
  const member = db.prepare('SELECT id FROM members WHERE name = ?').get(name.trim());
  return member ? makeResetLinkFor(db, Number(member.id), now) : undefined;
}

/** Makes a reset link for the Member with this id; undefined when there is none. */
export function makeResetLinkFor(db: Database, member: number, now: Date): ResetLink | undefined {
  const row = db.prepare('SELECT name FROM members WHERE id = ?').get(member);
  if (!row) return undefined;
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + HOURS * 60 * 60 * 1000).toISOString();
  transaction(db, () => {
    db.prepare('DELETE FROM password_resets WHERE member_id = ?').run(member);
    db.prepare('INSERT INTO password_resets (member_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      member,
      hashToken(token),
      now.toISOString(),
      expiresAt,
    );
    recordInstallation(db, { now: () => now }, { kind: 'reset_link_made', what: `made a reset link for ${String(row.name)}` });
  });
  return { path: `/reset.html#${token}`, expiresAt };
}

/** Whose password a link replaces, or undefined when it is unknown, used or expired. */
export function resetLinkMember(db: Database, token: string, now: Date): { id: number; name: string } | undefined {
  const row = db
    .prepare('SELECT m.id, m.name, r.expires_at FROM password_resets r JOIN members m ON m.id = r.member_id WHERE r.token_hash = ?')
    .get(hashToken(token));
  if (!row || new Date(String(row.expires_at)).getTime() < now.getTime()) return undefined;
  return { id: Number(row.id), name: String(row.name) };
}

/** Sets the new password through the link, uses the link up and ends all the Member's sign-ins. False when the link is not usable. */
export function useResetLink(db: Database, token: string, passwordHash: string, now: Date): boolean {
  return transaction(db, () => {
    const member = resetLinkMember(db, token, now);
    if (!member) return false;
    db.prepare('UPDATE members SET password_hash = ? WHERE id = ?').run(passwordHash, member.id);
    db.prepare('DELETE FROM password_resets WHERE member_id = ?').run(member.id);
    db.prepare('DELETE FROM sign_ins WHERE member_id = ?').run(member.id);
    return true;
  });
}
