// Admin Panel → WhatsApp. Owner only, checked on every request against a fresh read of the Users tab.
// GET ?part=status | templates | statuses. POST { action }: wa.save, wa.check, wa.test, wa.mode, wa.pause,
// wa.template.create, wa.retry, wa.sendnow. Secrets never leave the server (last 4 characters only). Every change and
// every message sent from here goes to the Audit log; messages also go to the Messages tab like the bot's.
import { ownerSession, sameOrigin } from '@/lib/auth.ts';
import { MetaError } from '@/lib/meta.ts';
import { key, setting } from '@/lib/metrics.ts';
import { KIND_NAMES, MD_PHONE, PAUSED, isPaused, templateFor } from '@/lib/reminders.ts';
import type { Row, Snapshot } from '@/lib/schema.ts';
import { DEMO, store } from '@/lib/store.ts';
import { nowIST } from '@/lib/time.ts';
import { ActionError, checkNewTemplate, isLive, pendingFor, retry, sendNow, testSend } from '@/lib/waActions.ts';
import type { SetupFacts } from '@/lib/waSetup.ts';
import { checkInput, conn, goLiveBlocker, loadConfig, markTested, meta, MODE_KEY, publicConfig, saveConfig, waStore } from '@/lib/whatsapp.ts';

type Entry = { action: string; target: string; field?: string; old_value?: string; new_value?: string };
const err = (status: number, error: string) => Response.json({ error }, { status });
const webhookUrl = (req: Request) => `${process.env.APP_URL || new URL(req.url).origin}/api/whatsapp/webhook`;

export async function GET(req: Request) {
  const o = await ownerSession();
  if (!o) return err(403, 'Only the owner can open the Admin Panel');
  const part = new URL(req.url).searchParams.get('part') ?? 'status';
  try {
    if (part === 'status') return Response.json(await status(req, o.snap));
    const c = await loadConfig();
    if (part === 'templates') {
      if (!c?.token_enc) return err(400, 'Save the WhatsApp settings first');
      return Response.json({ templates: await meta.templates(conn(c)), language: c.language, synced_at: nowIST() });
    }
    if (part === 'statuses') return Response.json({ statuses: [...(await waStore.statuses()).values()] });
    return err(400, 'Unknown part');
  } catch (e) {
    return err(e instanceof MetaError ? 400 : 502, e instanceof Error ? e.message : 'Could not read WhatsApp settings');
  }
}

/**
 * Status and setup facts. Never fails as a whole: a database problem is reported in plain words (setup.db_problem)
 * and the rest of the page still shows what to do.
 */
async function status(req: Request, snap: Snapshot) {
  let c = null, db_problem = '', delivery_updates = 0;
  try {
    c = await loadConfig();
    delivery_updates = (await waStore.statuses()).size;
  } catch (e) { db_problem = e instanceof Error ? e.message : 'The database could not be read.'; }
  const setup: SetupFacts = {
    db_problem, delivery_updates,
    enc_key_ok: Buffer.from(process.env.WA_ENC_KEY ?? '', 'base64').length === 32,
    bot_secret_set: (process.env.BOT_SECRET ?? '').length >= 16,
    site_url: process.env.APP_URL || new URL(req.url).origin,
  };
  return {
    ...publicConfig(c), demo: DEMO, mode: isLive(snap) ? 'live' : 'dry_run', paused: isPaused(snap.Settings),
    go_live_blocker: db_problem || goLiveBlocker(c), webhook_url: webhookUrl(req), md_phone: setting(snap, MD_PHONE),
    chosen: Object.fromEntries(KIND_NAMES.map(k => [k, templateFor(snap.Settings, k)])), setup,
  };
}

async function setSetting(snap: Snapshot, k: string, value: string, log: Entry[], action: string) {
  const old = snap.Settings.find(r => key(r.key) === k);
  if (old) await store.updateWhere('Settings', r => key(r.key) === k, { value });
  else await store.appendRow('Settings', { key: k, value });
  log.push({ action, target: k, field: 'value', old_value: old?.value ?? '', new_value: value });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return err(403, 'Bad origin');
  const o = await ownerSession();
  if (!o) return err(403, 'Only the owner can change WhatsApp settings');
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { snap, user } = o, log: Entry[] = [], at = nowIST();
  let reply: Record<string, unknown> = { ok: true }, messages: Row[] = [];
  try {
    const c = await loadConfig();
    switch (b.action) {
      case 'wa.save': {
        const changes = await saveConfig(checkInput(b, c), c);
        changes.forEach(x => log.push({ action: 'whatsapp.settings', target: 'wa_config', ...x }));
        if (isLive(snap)) await setSetting(snap, MODE_KEY, 'dry_run', log, 'whatsapp.dry_run'); // new settings need a new test
        reply = { ok: true, changed: changes.map(x => x.field) };
        break;
      }
      case 'wa.check': {
        if (!c?.token_enc) return err(400, 'Save the WhatsApp settings first');
        reply = { ok: true, phone: await meta.phone(conn(c)) };
        log.push({ action: 'whatsapp.check', target: 'meta', new_value: 'connected' });
        break;
      }
      case 'wa.test': {
        const t = await testSend(snap, c, meta, b.to, b.template);
        const ok = t.r.status === 'accepted';
        if (ok) await markTested(t.phone);
        messages = [{ timestamp: at, employee_id: '', type: 'test', message: t.text, delivery_status: t.r.status, to: t.phone,
          template: t.template, params: JSON.stringify(t.params), wamid: t.r.wamid }];
        log.push({ action: ok ? 'whatsapp.test_ok' : 'whatsapp.test_failed', target: t.phone, new_value: `${t.template}: ${t.r.status}`.slice(0, 300) });
        reply = ok ? { ok, detail: `Meta accepted the test to ${t.phone}` } : { ok, detail: t.r.status.replace(/^failed: /, '') };
        break;
      }
      case 'wa.mode': {
        const live = b.live === true, blocker = live ? goLiveBlocker(c) : '';
        if (blocker) return err(400, blocker);
        if (live !== isLive(snap)) await setSetting(snap, MODE_KEY, live ? 'live' : 'dry_run', log, live ? 'whatsapp.live' : 'whatsapp.dry_run');
        break;
      }
      case 'wa.pause': {
        const paused = b.paused === true;
        if (paused !== isPaused(snap.Settings)) await setSetting(snap, PAUSED, paused ? 'yes' : 'no', log, paused ? 'whatsapp.pause' : 'whatsapp.resume');
        break;
      }
      case 'wa.template.create': {
        if (!c?.token_enc) return err(400, 'Save the WhatsApp settings first');
        const t = checkNewTemplate(b);
        const r = await meta.createTemplate(conn(c), t);
        log.push({ action: 'whatsapp.template.submit', target: t.name, new_value: `${t.language} ${t.category}: ${r.status}` });
        reply = { ok: true, status: r.status };
        break;
      }
      case 'wa.retry': {
        const row = await retry(snap, c, meta, b.row, await waStore.statuses(), at);
        messages = [row];
        log.push({ action: 'whatsapp.retry', target: row.to, old_value: `row ${String(b.row)}`, new_value: row.delivery_status });
        reply = { ok: true, status: row.delivery_status };
        break;
      }
      case 'wa.sendnow': {
        const id = typeof b.employee_id === 'string' && b.employee_id ? b.employee_id : undefined;
        messages = await sendNow(snap, c, meta, pendingFor(snap, at, id), at);
        const count = (s: string) => messages.filter(m => m.delivery_status.startsWith(s)).length;
        const summary = `${messages.length} messages: ${count('accepted')} sent, ${count('dry run')} dry run, ${count('paused')} paused, ${count('failed')} failed, ${count('no number')} no number`;
        log.push({ action: 'whatsapp.send_now', target: id ?? 'everyone pending', new_value: summary });
        reply = { ok: true, detail: summary };
        break;
      }
      default:
        return err(400, 'Unknown action');
    }
    if (messages.length) await store.appendRows('Messages', messages);
    for (const e of log) await store.appendRow('Audit log', { timestamp: at, email: user.email, ...e });
    return reply.ok === false ? err(400, String(reply.detail)) : Response.json(reply);
  } catch (e) {
    const m = e instanceof Error ? e.message : 'Failed';
    if (!(e instanceof ActionError || e instanceof MetaError)) console.error('[api/admin/whatsapp]', m); // never includes a secret
    const user400 = e instanceof ActionError || e instanceof MetaError || /Phone number ID|WABA|API version|access token|Paste|language|app secret|verify token/.test(m);
    return err(user400 ? 400 : 502, m);
  }
}
