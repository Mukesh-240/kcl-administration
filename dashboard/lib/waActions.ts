// What the Admin Panel's WhatsApp buttons do, as functions of (sheet snapshot, settings, Meta). No auth and no writes
// here: the route checks the owner, writes the Messages rows these return, and logs to the Audit log.
import type { MetaApi, NewTemplate, Template } from './meta.ts';
import { key, setting, upcoming } from './metrics.ts';
import { normalizePhone } from './people.ts';
import { KINDS, MD_PHONE, TEMPLATE_RE, allowedTemplates, isPaused, paramsFor, renderBody, templateFor, type Kind } from './reminders.ts';
import type { Row, Snapshot } from './schema.ts';
import { checkBotMessage, conn, MODE_KEY, type StatusRow, type WaConfig } from './whatsapp.ts';

export class ActionError extends Error {}
const fail = (m: string): never => { throw new ActionError(m); };
export const isLive = (snap: Pick<Snapshot, 'Settings'>): boolean => setting(snap as Snapshot, MODE_KEY) === 'live';

/**
 * One message, the same way the bot decides: paused or dry run send nothing (and say so); live goes to Meta.
 * `force` (the owner's test) sends even in dry run, never while paused.
 */
export async function deliver(snap: Pick<Snapshot, 'Settings'>, c: WaConfig | null, m: MetaApi, to: string, template: string, params: string[],
  force = false): Promise<{ status: string; wamid: string }> {
  if (!to) return { status: 'no number', wamid: '' };
  if (isPaused(snap.Settings)) return { status: 'paused', wamid: '' };
  if (!force && !isLive(snap)) return { status: 'dry run', wamid: '' };
  if (!c?.token_enc) return { status: 'failed: WhatsApp settings not saved', wamid: '' };
  const r = await m.send(conn(c), to, template, params);
  return { status: r.ok ? 'accepted' : 'failed: ' + r.detail.slice(0, 400), wamid: r.wamid };
}

/** A Messages row, with what the panel needs to retry it and to match Meta's delivery statuses. */
export const messageRow = (at: string, employee_id: string, type: string, text: string, r: { status: string; wamid: string },
  to: string, template: string, params: string[]): Row =>
  ({ timestamp: at, employee_id, type, message: text, delivery_status: r.status, to, template, params: JSON.stringify(params), wamid: r.wamid });

/** Sample values for a template's {{n}} variables: the kind's own samples where the template is one of ours. */
export function sampleParams(t: Template, settings: Row[]): string[] {
  const kind = (Object.keys(KINDS) as Kind[]).find(k => templateFor(settings, k) === t.name);
  const own: readonly string[] = kind ? KINDS[kind].sample : [];
  return Array.from({ length: t.vars }, (_, i) => own[i] ?? `Test ${i + 1}`);
}

/** The owner's test: any approved template, to any number, sample values filled in. Works in dry run; not while paused. */
export async function testSend(snap: Snapshot, c: WaConfig | null, m: MetaApi, toRaw: unknown, templateName: unknown) {
  const { phone } = normalizePhone(toRaw);
  if (!phone) fail('Enter a 10-digit mobile number, or 91 and 10 digits');
  if (!c?.token_enc) return fail('Save the WhatsApp settings first');
  if (isPaused(snap.Settings)) fail('Sending is paused. Resume sending first.');
  const name = typeof templateName === 'string' && templateName ? templateName : templateFor(snap.Settings, 'test');
  const t = (await m.templates(conn(c))).find(x => x.name === name && x.language === c.language)
    ?? fail(`Meta has no template "${name}" in language ${c.language}. Sync templates or pick another.`);
  if (t.status !== 'APPROVED') fail(`"${name}" is ${t.status.toLowerCase()} in Meta, not approved yet.`);
  const params = sampleParams(t, snap.Settings);
  const r = await deliver(snap, c, m, phone, name, params, true);
  return { phone, template: name, params, text: renderBody(t.body, params), r };
}

const LANG_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/;
/** A new template for Meta: name, language, category, body with {{1}}..{{n}} in order, one sample per variable. */
export function checkNewTemplate(b: Record<string, unknown>): NewTemplate {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const t = { name: s(b.name), language: s(b.language), category: s(b.category) === 'MARKETING' ? 'MARKETING' as const : 'UTILITY' as const,
    body: s(b.body), footer: s(b.footer), samples: Array.isArray(b.samples) ? b.samples.map(s) : [] };
  if (!TEMPLATE_RE.test(t.name)) fail('Name: lowercase letters, digits and _ only, e.g. checklist_reminder_v2');
  if (!LANG_RE.test(t.language)) fail('Language is a code like en or en_US');
  if (!t.body || t.body.length > 1024) fail('Body: 1 to 1024 characters');
  if (t.footer.length > 60) fail('Footer: at most 60 characters');
  const nums = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map(x => Number(x[1]));
  const n = Math.max(0, ...nums);
  if (nums.some(x => x < 1) || nums.length !== n || new Set(nums).size !== n) fail('Variables must be {{1}}, {{2}}… in order, each used once');
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(t.body)) fail('Meta refuses a body that starts or ends with a variable: add words around it');
  if (t.samples.length !== n || t.samples.some(x => !x)) fail(`Give a sample value for each of the ${n} variable${n === 1 ? '' : 's'}`);
  return t;
}

/** Who "Send now" goes to: one pending person, or everyone pending right now. */
export function pendingFor(snap: Snapshot, now: string, employeeId?: string): Row[] {
  const list = upcoming(snap.Employees, snap.Submissions, now).map(u => u.employee);
  if (!employeeId) return list;
  const one = list.filter(e => key(e.employee_id) === key(employeeId));
  return one.length ? one : fail(`${employeeId} has no checklist pending right now`);
}

/** "Send now": the reminder template, to each person given; in batches so 70 people fit the server's time limit. */
export async function sendNow(snap: Snapshot, c: WaConfig | null, m: MetaApi, people: Row[], at: string): Promise<Row[]> {
  const template = templateFor(snap.Settings, 'reminder'), out: Row[] = [];
  for (let i = 0; i < people.length; i += 10) {
    out.push(...await Promise.all(people.slice(i, i + 10).map(async e => {
      const params = paramsFor('reminder', e), to = normalizePhone(e.phone).phone;
      const r = await deliver(snap, c, m, to, template, params);
      return messageRow(at, e.employee_id, 'manual_reminder', `Hi ${e.name}, please submit your checklist by ${e.deadline}. ${e.form_link ?? ''}`.trim(), r, to, template, params);
    })));
  }
  return out;
}

/** Failed = the bot or the server said so, or Meta's webhook did later. */
export const isFailed = (r: Row, statuses: Map<string, StatusRow>): boolean =>
  (r.delivery_status ?? '').startsWith('failed') || statuses.get(r.wamid ?? '')?.status === 'failed';

/** "Retry": the same template and values to the same number, as a new row (the failed one stays as it was). */
export async function retry(snap: Snapshot, c: WaConfig | null, m: MetaApi, rowNo: unknown, statuses: Map<string, StatusRow>, at: string): Promise<Row> {
  const old = snap.Messages.find(r => r._row === String(rowNo)) ?? fail('Message not found');
  if (!isFailed(old, statuses)) fail('Only a failed message can be retried');
  let params: unknown = [];
  try { params = JSON.parse(old.params || '[]'); } catch { params = null; }
  if (!old.to || !old.template || !Array.isArray(params)) fail('This message was logged before retries were possible: it has no number or template');
  const p = (params as unknown[]).map(String);
  const r = await deliver(snap, c, m, old.to, old.template, p);
  return messageRow(at, old.employee_id, old.type, `Retry of ${old.timestamp}: ${old.message}`, r, old.to, old.template, p);
}

/**
 * One message from the bot (POST /api/bot/send). The server decides again, from the sheet and the saved settings:
 * only the template the owner chose for that kind (Templates page) with its exact parameter count; paused -> "paused";
 * not live -> "dry run"; only numbers in People, Managers or the MD's. Sent with the token and IDs saved in the panel.
 */
export async function botSend(b: Record<string, unknown>, snap: Pick<Snapshot, 'Settings' | 'Reminders' | 'People' | 'Managers'>,
  c: WaConfig | null, m: MetaApi): Promise<{ code: number; status: string; wamid: string }> {
  let msg;
  try { msg = checkBotMessage(b, allowedTemplates(snap.Settings, snap.Reminders)); } catch (e) { return { code: 400, status: 'failed: ' + (e as Error).message, wamid: '' }; }
  if (isPaused(snap.Settings)) return { code: 200, status: 'paused', wamid: '' };
  const numbers = [...snap.People, ...snap.Managers].map(r => normalizePhone(r.phone).phone).concat(normalizePhone(setting(snap as Snapshot, MD_PHONE)).phone);
  if (!numbers.includes(msg.to)) return { code: 400, status: 'failed: number is not in People, Managers or the MD number', wamid: '' };
  const r = await deliver(snap, c, m, msg.to, msg.template, msg.params);
  return { code: 200, ...r };
}
