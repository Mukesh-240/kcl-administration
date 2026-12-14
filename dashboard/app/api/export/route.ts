// "Download all data": one .xlsx of every subject (see lib/exportAll.ts). Owner and MD only, checked on a fresh read.
// Users and Settings are never exported, so no login, password, token or key can leave this way.
import { findUser, sessionEmail } from '@/lib/auth.ts';
import { exportSheets } from '@/lib/exportAll.ts';
import { store } from '@/lib/store.ts';
import { nowIST } from '@/lib/time.ts';
import { xlsxResponse } from '@/lib/xlsxServer.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export async function GET(req: Request) {
  const email = await sessionEmail();
  if (!email) return Response.json({ error: 'Not signed in' }, { status: 401 });
  const q = new URL(req.url).searchParams, from = q.get('from') ?? '', to = q.get('to') ?? '';
  if ((from && !DAY.test(from)) || (to && !DAY.test(to))) return Response.json({ error: 'Dates must be yyyy-mm-dd' }, { status: 400 });
  if (from && to && from > to) return Response.json({ error: 'From is after To' }, { status: 400 });
  try {
    const snap = await store.readAll(true);
    const user = findUser(snap.Users, email);
    if (user?.role !== 'owner' && user?.role !== 'md') return Response.json({ error: 'Only the owner and MD can download all data' }, { status: 403 });
    const at = nowIST();
    const range = from || to ? `-${from || 'start'}-to-${to || at.slice(0, 10)}` : '';
    return await xlsxResponse(exportSheets(snap, { from, to }, { by: user.email, at }), `kcl-all-data-${at.slice(0, 10)}${range}.xlsx`);
  } catch (e) {
    console.error('[api/export]', e);
    return Response.json({ error: e instanceof Error ? e.message : 'Download failed' }, { status: 502 });
  }
}
