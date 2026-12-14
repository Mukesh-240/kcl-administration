// "Add employees" from Excel. Owner only (the Admin Panel's gate, checked again here).
// GET: the template. POST { rows }: the check, nothing written. POST { rows, confirm, expect }: checks again on a fresh
// read and, only if every value to be written (and replaced) is still what the preview showed, appends new people, updates changed cells (blanks never erase,
// nobody is removed) and writes the Audit log. Forms and person tabs follow on the bot's 5-minute build check.
import { createHash } from 'node:crypto';
import { ownerSession, sameOrigin } from '@/lib/auth.ts';
import { fingerprint, planImport, templateSheets } from '@/lib/peopleImport.ts';
import { key } from '@/lib/metrics.ts';
import { store } from '@/lib/store.ts';
import { nowIST } from '@/lib/time.ts';
import { xlsxResponse } from '@/lib/xlsxServer.ts';

export async function GET() {
  const o = await ownerSession();
  if (!o) return Response.json({ error: 'Only the owner can add employees' }, { status: 403 });
  return xlsxResponse(templateSheets(o.snap), `kcl-employees-template-${nowIST().slice(0, 10)}.xlsx`);
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: 'Bad origin' }, { status: 403 });
  const o = await ownerSession();
  if (!o) return Response.json({ error: 'Only the owner can add employees' }, { status: 403 });
  const b = ((await req.json().catch(() => null)) ?? {}) as { rows?: unknown; confirm?: boolean; expect?: string };
  let plan;
  try { plan = planImport(b.rows, o.snap); } catch (e) { return Response.json({ error: e instanceof Error ? e.message : 'Invalid file' }, { status: 400 }); }
  const token = createHash('sha256').update(fingerprint(plan)).digest('hex');
  const preview = { rows: plan.rows, counts: plan.counts, token };
  if (!b.confirm) return Response.json(preview);
  if (b.expect !== token) {
    return Response.json({ error: 'The sheet changed since this preview. Upload the file again to see the new check.', ...preview }, { status: 409 });
  }
  if (!plan.adds.length && !plan.edits.length) return Response.json({ error: 'Nothing to save: every row is unchanged or has errors' }, { status: 400 });
  try {
    await store.appendRows('People', plan.adds);
    if (plan.edits.length) await store.updateMany('People', plan.edits.map(e => ({ where: r => key(r.employee_id) === key(e.id), patch: e.patch })));
    const at = nowIST();
    await store.appendRows('Audit log', plan.log.map(l => ({ timestamp: at, email: o.user.email, ...l })));
    return Response.json({ ok: true, ...preview });
  } catch (e) {
    console.error('[api/admin/people-import]', e);
    return Response.json({ error: e instanceof Error ? e.message : 'Write failed' }, { status: 502 });
  }
}
