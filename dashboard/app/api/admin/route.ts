// Owner-only writes. Every successful change appends Audit log rows (one per changed field).
import { applyAction, BadRequest } from '@/lib/admin.ts';
import { findUser, sameOrigin, sessionEmail } from '@/lib/auth.ts';
import { DEMO, store } from '@/lib/store.ts';
import { setPassword } from '@/lib/supabase.ts';
import { nowIST } from '@/lib/time.ts';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: 'Bad origin' }, { status: 403 });
  const email = await sessionEmail();
  if (!email) return Response.json({ error: 'Not signed in' }, { status: 401 });
  try {
    const snap = await store.readAll(true); // fresh: role and rows must be current before writing
    const user = findUser(snap.Users, email);
    if (user?.role !== 'owner') return Response.json({ error: 'Only the owner can make changes' }, { status: 403 });
    const body = await req.json().catch(() => null);
    // Demo mode has no Supabase: passwords are accepted and dropped.
    const entries = await applyAction(body, snap, user, { ...store, setPassword: DEMO ? async () => {} : setPassword });
    const at = nowIST();
    await store.appendRows('Audit log', entries.map(e => ({ timestamp: at, email: user.email, ...e }))); // one write, even for a bulk edit
    return Response.json({ ok: true, changes: entries.length });
  } catch (e) {
    if (e instanceof BadRequest) return Response.json({ error: e.message }, { status: 400 });
    console.error('[api/admin]', e);
    return Response.json({ error: e instanceof Error ? e.message : 'Write failed' }, { status: 502 });
  }
}
