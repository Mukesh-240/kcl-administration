// The only read endpoint. Returns every tab the signed-in user may see, already filtered by role.
import { findUser, sessionEmail } from '@/lib/auth.ts';
import { scopeFor } from '@/lib/metrics.ts';
import { DEMO, store } from '@/lib/store.ts';
import { nowIST } from '@/lib/time.ts';

export async function GET() {
  const email = await sessionEmail();
  if (!email) return Response.json({ error: 'Not signed in' }, { status: 401 });
  try {
    const snap = await store.readAll();
    const user = findUser(snap.Users, email);
    if (!user) return Response.json({ error: `${email} is not in the Users tab` }, { status: 403 });
    return Response.json({ user, data: scopeFor(snap, user), fetchedAt: nowIST(), demo: DEMO },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[api/data]', e);
    return Response.json({ error: e instanceof Error ? e.message : 'Could not read the sheet' }, { status: 502 });
  }
}
