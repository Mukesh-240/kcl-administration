// Session = HMAC-signed cookie holding only the email. The role is looked up in the Users tab on every
// request, so removing someone in the sheet locks them out within one cache period.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers.js';
import { ROLES, type Role, type Row, type Snapshot, type User } from './schema.ts';
import { DEMO, store } from './store.ts';
import { nowIST } from './time.ts';

export const SESSION_COOKIE = 'kcl_session';
export const DEMO_ROLE_COOKIE = 'kcl_demo_role';
export const SESSION_MAX_AGE = 7 * 24 * 3600; // seconds

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error('AUTH_SECRET must be set (32+ characters)');
  return s;
}
const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url');

export function makeSession(email: string, now = Date.now()): string {
  const p = Buffer.from(JSON.stringify({ email, exp: now + SESSION_MAX_AGE * 1000 })).toString('base64url');
  return `${p}.${sign(p)}`;
}

export function readSession(value: string | undefined, now = Date.now()): string | null {
  const [p, s] = (value ?? '').split('.');
  if (!p || !s) return null;
  const a = Buffer.from(s), b = Buffer.from(sign(p));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { email, exp } = JSON.parse(Buffer.from(p, 'base64url').toString());
    return typeof email === 'string' && typeof exp === 'number' && exp > now ? email : null;
  } catch {
    return null;
  }
}

export function findUser(users: Row[], email: string): User | null {
  const e = email.trim().toLowerCase();
  const r = users.find(u => (u.email ?? '').trim().toLowerCase() === e);
  const role = (r?.role ?? '').trim().toLowerCase() as Role;
  if (!r || !ROLES.includes(role) || /^(n|no)$/i.test((r.active ?? '').trim())) return null; // disabled: out at the next request
  return { email: e, role, manager_id: (r.manager_id ?? '').trim() };
}

/** Email from the cookie (or the demo role), without touching the sheet. */
export async function sessionEmail(): Promise<string | null> {
  const jar = await cookies();
  if (DEMO) return `${demoRole(jar.get(DEMO_ROLE_COOKIE)?.value)}@kcl.test`;
  return readSession(jar.get(SESSION_COOKIE)?.value);
}

const demoRole = (v: string | undefined): Role => (ROLES.includes(v as Role) ? (v as Role) : 'owner');

/** Signed-in user with their current role, or null. */
export async function currentUser(snap?: Snapshot): Promise<User | null> {
  const email = await sessionEmail();
  if (!email) return null;
  return findUser((snap ?? (await store.readAll())).Users, email);
}

/**
 * The Admin Panel's gate, for every page and API call: the signed-in user, read fresh from the Users tab, must be an
 * active owner. Anyone else (MD, manager, a disabled or removed login) gets null.
 */
export async function ownerSession(): Promise<{ user: User; snap: Snapshot } | null> {
  const email = await sessionEmail();
  if (!email) return null;
  const snap = await store.readAll(true);
  const user = findUser(snap.Users, email);
  return user?.role === 'owner' ? { user, snap } : null;
}

/** Rejects cross-site POSTs: Origin must match APP_URL (or this host when APP_URL is unset). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  const expected = process.env.APP_URL ? new URL(process.env.APP_URL).origin : new URL(req.url).origin;
  return origin === expected;
}

export const cookieOpts = (maxAge: number) => ({
  httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge,
});

// Lockout: 5 wrong passwords in a row lock the account for 15 minutes (the owner can unlock sooner).
// State lives in the Users tab (failed_logins, locked_until as IST "yyyy-MM-dd HH:mm:ss"), so the owner can see it.
export const MAX_FAILS = 5;
export const LOCK_MINUTES = 15;

/** The lock end time if the account is locked right now, else null. */
export function lockedUntil(row: Row, now = new Date()): string | null {
  const until = (row.locked_until ?? '').trim();
  return until && until > nowIST(now) ? until : null;
}

/** Cells to write after a wrong password. An expired lock starts the count again. */
export function afterFailure(row: Row, now = new Date()): { failed_logins: string; locked_until: string } {
  const expired = (row.locked_until ?? '').trim() !== '' && !lockedUntil(row, now);
  const fails = (expired ? 0 : Number(row.failed_logins) || 0) + 1;
  return fails >= MAX_FAILS
    ? { failed_logins: String(fails), locked_until: nowIST(new Date(now.getTime() + LOCK_MINUTES * 60_000)) }
    : { failed_logins: String(fails), locked_until: '' };
}
