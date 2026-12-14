// Email + password sign-in. Supabase checks the password; the Users tab decides who may enter and with what role.
import { NextResponse } from 'next/server';
import { afterFailure, cookieOpts, findUser, lockedUntil, makeSession, MAX_FAILS, sameOrigin, SESSION_COOKIE, SESSION_MAX_AGE } from '@/lib/auth.ts';
import { key } from '@/lib/metrics.ts';
import { DEMO, store } from '@/lib/store.ts';
import { checkPassword } from '@/lib/supabase.ts';
import { nowIST } from '@/lib/time.ts';

const WRONG = 'Wrong email or password.';
const locked = (until: string) =>
  Response.json({ error: `Too many failed attempts. Try again after ${until.slice(11, 16)} IST, or ask the owner to unlock you.` }, { status: 423 });

export async function POST(req: Request) {
  if (DEMO) return Response.json({ error: 'Demo mode: pick a role instead' }, { status: 404 });
  if (!sameOrigin(req)) return Response.json({ error: 'Bad origin' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200 || !password || password.length > 200) {
    return Response.json({ error: WRONG }, { status: 401 });
  }

  try {
    const snap = await store.readAll(true); // fresh: lock state must be current
    const user = findUser(snap.Users, email);
    const row = snap.Users.find(r => key(r.email) === email);
    const until = row && lockedUntil(row);
    if (until) return locked(until);

    const ok = await checkPassword(email, password);
    // ponytail: emails not in Users get the same answer and are not counted; there is no account to lock.
    if (!user || !row) return Response.json({ error: WRONG }, { status: 401 });
    const where = (r: Record<string, string>) => key(r.email) === email;

    if (!ok) {
      const patch = afterFailure(row);
      await store.updateWhere('Users', where, patch);
      if (patch.locked_until) {
        await store.appendRow('Audit log', { timestamp: nowIST(), email, action: 'login.locked', target: email,
          field: 'locked_until', new_value: `${patch.locked_until} (${MAX_FAILS} wrong passwords)` });
        return locked(patch.locked_until);
      }
      return Response.json({ error: WRONG }, { status: 401 });
    }

    if ((row.failed_logins ?? '') !== '' && row.failed_logins !== '0') await store.updateWhere('Users', where, { failed_logins: '0', locked_until: '' });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, makeSession(user.email), cookieOpts(SESSION_MAX_AGE));
    return res;
  } catch (e) {
    console.error('[auth/login]', e);
    return Response.json({ error: 'Sign-in is unavailable right now. Try again in a minute.' }, { status: 502 });
  }
}
