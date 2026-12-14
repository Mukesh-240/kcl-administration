// Meta WhatsApp Cloud API: check connection, templates, send. Server-side only; the token is unsealed per call and is
// never returned, logged or put in an error. DEMO_MODE uses fakeMeta, which never touches the network.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type Conn = { api_version: string; phone_id: string; waba_id: string; token: string; language: string };
export type PhoneInfo = {
  number: string; verified_name: string; name_status: string; quality: string; limit: string; waba_name: string; review: string;
};
export type Template = {
  id: string; name: string; language: string; status: string; category: string; body: string; vars: number; reason: string;
};
export type SendResult = { ok: boolean; wamid: string; detail: string };
export type NewTemplate = { name: string; language: string; category: 'UTILITY' | 'MARKETING'; body: string; samples: string[]; footer: string };
export type MetaApi = {
  phone(c: Conn): Promise<PhoneInfo>;
  templates(c: Conn): Promise<Template[]>;
  createTemplate(c: Conn, t: NewTemplate): Promise<{ id: string; status: string }>;
  send(c: Conn, to: string, template: string, params: string[]): Promise<SendResult>;
};

export class MetaError extends Error {}

type GraphError = { message?: string; title?: string; code?: number; error_subcode?: number; error_user_msg?: string };
const PLAIN: Record<number, string> = {
  190: 'The access token is wrong or has expired. Make a new permanent (system user) token in Meta and paste it here.',
  102: 'The access token is wrong or has expired. Make a new permanent token in Meta and paste it here.',
  10: 'The token does not have permission for this. Give the system user whatsapp_business_messaging and whatsapp_business_management.',
  200: 'The token does not have permission for this. Give the system user whatsapp_business_messaging and whatsapp_business_management.',
  100: 'Meta did not recognise a value. Check the phone number ID and WABA ID (both long numbers from WhatsApp Manager).',
  4: 'Too many requests to Meta. Wait a few minutes and try again.',
  80007: 'This WhatsApp account hit its rate limit. Wait and try again.',
  130429: 'Sending too fast for this number. Try again in a minute.',
  131030: 'This number is not on the test recipient list. In Meta, add it under API Setup, or use a real business number.',
  131026: 'WhatsApp could not deliver: the number may not be on WhatsApp, or the person has not accepted the latest terms.',
  131047: 'More than 24 hours since this person last wrote: only an approved template can be sent.',
  131049: 'Meta held this message back to protect the person’s experience (too many business messages). Try later.',
  132000: 'The number of variables does not match the template. Check the template and its {{1}}… variables.',
  132001: 'Meta has no approved template with this name and language. Sync templates and check the language.',
  132005: 'A variable is too long for the template.',
  132007: 'The text breaks Meta’s rules for templates.',
  132012: 'A variable has the wrong format for the template.',
  133010: 'This phone number is not registered with the WhatsApp Cloud API yet. Register it in WhatsApp Manager.',
  368: 'Meta has temporarily blocked this account for policy reasons. Check WhatsApp Manager for a notice.',
  131031: 'The WhatsApp account is locked or restricted. Check WhatsApp Manager.',
  131042: 'There is a payment problem on the WhatsApp account. Add or fix the payment method in Meta Business settings.',
};
/** Meta's error, in words the owner can act on. Meta's own words and the code stay at the end, for support. */
export function explainMetaError(status: number, e: GraphError = {}): string {
  const c = e.code, why = e.error_user_msg || e.message || e.title || 'no detail';
  const head = (c !== undefined && PLAIN[c]) || (status >= 500 ? 'Meta is having trouble right now. Try again in a few minutes.' : 'Meta refused the request.');
  return `${head} (Meta says: ${why.slice(0, 300)}; code ${c ?? '–'}${e.error_subcode ? `/${e.error_subcode}` : ''})`;
}

async function graph<T>(c: Conn, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`https://graph.facebook.com/${c.api_version}/${path}`, {
      method: init?.method ?? 'GET', cache: 'no-store',
      headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new MetaError('Could not reach Meta (graph.facebook.com). Check the internet connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: GraphError };
  if (!res.ok || data.error) throw new MetaError(explainMetaError(res.status, data.error));
  return data;
}

type RawTemplate = { id: string; name: string; language: string; status: string; category: string; rejected_reason?: string;
  components?: { type: string; text?: string }[] };
const countVars = (body: string) => Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1])));
export const toTemplate = (t: RawTemplate): Template => {
  const body = t.components?.find(x => x.type === 'BODY')?.text ?? '';
  return { id: t.id, name: t.name, language: t.language, status: t.status, category: t.category, body, vars: countVars(body),
    reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : '' };
};

const TIERS: Record<string, string> = { TIER_50: '50', TIER_250: '250', TIER_1K: '1,000', TIER_10K: '10,000', TIER_100K: '100,000', TIER_UNLIMITED: 'unlimited' };
const TEMPLATE_FIELDS = 'fields=name,status,category,language,components,rejected_reason&limit=100';

export const realMeta: MetaApi = {
  async phone(c) {
    const p = await graph<Record<string, string>>(c, `${c.phone_id}?fields=display_phone_number,verified_name,name_status,quality_rating,messaging_limit_tier`);
    const w = await graph<Record<string, string>>(c, `${c.waba_id}?fields=name,account_review_status`);
    return { number: p.display_phone_number ?? '', verified_name: p.verified_name ?? '', name_status: p.name_status ?? '',
      quality: p.quality_rating ?? 'UNKNOWN', limit: p.messaging_limit_tier ? `${TIERS[p.messaging_limit_tier] ?? p.messaging_limit_tier} people a day` : 'not shown',
      waba_name: w.name ?? '', review: w.account_review_status ?? '' };
  },
  async templates(c) {
    const out: Template[] = [];
    let after = '';
    for (let i = 0; i < 10; i++) { // ponytail: 10 pages of 100 is far more templates than KCL will have
      const page = await graph<{ data: RawTemplate[]; paging?: { next?: string; cursors?: { after?: string } } }>(c,
        `${c.waba_id}/message_templates?${TEMPLATE_FIELDS}${after ? `&after=${encodeURIComponent(after)}` : ''}`);
      out.push(...page.data.map(toTemplate));
      after = page.paging?.next ? page.paging.cursors?.after ?? '' : '';
      if (!after) break;
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  async createTemplate(c, t) {
    const components: unknown[] = [{ type: 'BODY', text: t.body, ...(t.samples.length ? { example: { body_text: [t.samples] } } : {}) }];
    if (t.footer) components.push({ type: 'FOOTER', text: t.footer });
    return graph<{ id: string; status: string }>(c, `${c.waba_id}/message_templates`, { method: 'POST',
      body: { name: t.name, language: t.language, category: t.category, components } });
  },
  async send(c, to, template, params) {
    try {
      const r = await graph<{ messages?: { id: string }[] }>(c, `${c.phone_id}/messages`, { method: 'POST', body: {
        messaging_product: 'whatsapp', to, type: 'template', template: { name: template, language: { code: c.language },
          ...(params.length ? { components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text })) }] } : {}) } } });
      return { ok: true, wamid: r.messages?.[0]?.id ?? '', detail: 'accepted' };
    } catch (e) {
      return { ok: false, wamid: '', detail: e instanceof Error ? e.message : 'failed' };
    }
  },
};

/** Webhook signature: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body), compared in constant time. */
export function validSignature(raw: string, header: string | null, appSecret: string): boolean {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const want = Buffer.from(createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex'));
  const got = Buffer.from(header.slice(7));
  return want.length === got.length && timingSafeEqual(want, got);
}

export type StatusUpdate = { wamid: string; status: string; at: string; error: string; to: string };
/** statuses[] from a webhook body (field "messages"); everything else in it is ignored. */
export function statusesFrom(body: unknown): StatusUpdate[] {
  const b = body as { entry?: { changes?: { field?: string; value?: { statuses?: Record<string, unknown>[] } }[] }[] };
  return (b?.entry ?? []).flatMap(e => e.changes ?? []).filter(c => c.field === 'messages')
    .flatMap(c => c.value?.statuses ?? []).filter(s => typeof s.id === 'string' && typeof s.status === 'string')
    .map(s => {
      const err = (s.errors as GraphError[] | undefined)?.[0];
      return { wamid: s.id as string, status: String(s.status), to: String(s.recipient_id ?? ''),
        at: new Date(Number(s.timestamp) * 1000 || Date.now()).toISOString(), error: err ? explainMetaError(400, err) : '' };
    });
}

/**
 * The webhook's whole decision for a POST: without a valid Meta signature over these exact bytes, nothing is read
 * (401), including when no app secret is saved yet. Signed but not JSON: 400. Otherwise the status updates in it.
 */
export function webhookUpdates(raw: string, header: string | null, appSecret: string): { code: 200 | 400 | 401; updates: StatusUpdate[] } {
  if (!validSignature(raw, header, appSecret)) return { code: 401, updates: [] };
  try { return { code: 200, updates: statusesFrom(JSON.parse(raw)) }; } catch { return { code: 400, updates: [] }; }
}

const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };
/** Webhooks can arrive out of order: keep the furthest status (failed beats everything). */
export const laterStatus = (a: string | undefined, b: string): string => ((RANK[b] ?? 0) >= (RANK[a ?? ''] ?? 0) ? b : (a ?? b));

// ---------- demo: a fake Meta, in memory, never on the network ----------
const g = globalThis as unknown as { __kclMeta?: Template[]; __kclSent?: number };
const DEMO_TEMPLATES: Template[] = [
  ['checklist_reminder', 'APPROVED', 'Hi {{1}}, a reminder that your activity checklist for this shift is due by {{2}}. Please fill it in here: {{3}}'],
  ['checklist_followup', 'APPROVED', 'Hi {{1}}, your activity checklist for this shift was due at {{2}} and has not been received. Please fill it in now: {{3}}'],
  ['checklist_manager_alert', 'APPROVED', 'Checklist not received: {{1}} (employee ID {{2}}) has not submitted the activity checklist due at {{3}}.'],
  ['checklist_shift_summary', 'PENDING', 'Activity checklist summary for the {{1}} shift on {{2}}. Submitted ({{3}}): {{4}}. Not submitted ({{5}}): {{6}}.'],
  ['kcl_connection_test', 'APPROVED', 'This is a test message from the KCL Activity Checklist. If you received it, WhatsApp messages are working.'],
  ['checklist_reminder_short', 'REJECTED', 'Hi {{1}}, checklist due {{2}}!! Click now {{3}}'],
].map(([name, status, body], i) => ({ id: `demo-${i + 1}`, name, language: 'en', status, category: 'UTILITY', body, vars: countVars(body),
  reason: status === 'REJECTED' ? 'INVALID_FORMAT' : '' }));

export const fakeMeta: MetaApi = {
  async phone(c) {
    if (c.token.length < 20) throw new MetaError(explainMetaError(401, { code: 190, message: 'Invalid OAuth access token' }));
    return { number: '+91 98400 00000', verified_name: 'KCL (demo)', name_status: 'APPROVED', quality: 'GREEN', limit: '1,000 people a day',
      waba_name: 'KCL Limited (demo)', review: 'APPROVED' };
  },
  async templates() { return [...(g.__kclMeta ??= DEMO_TEMPLATES)]; },
  async createTemplate(_c, t) {
    const list = (g.__kclMeta ??= DEMO_TEMPLATES);
    if (list.some(x => x.name === t.name && x.language === t.language)) throw new MetaError(explainMetaError(400, { code: 100, message: 'Template name already exists in this language' }));
    const nt = { id: `demo-${list.length + 1}`, name: t.name, language: t.language, status: 'PENDING', category: t.category, body: t.body, vars: countVars(t.body), reason: '' };
    g.__kclMeta = [...list, nt];
    return { id: nt.id, status: nt.status };
  },
  async send(_c, to, template) {
    const t = (g.__kclMeta ??= DEMO_TEMPLATES).find(x => x.name === template);
    if (!t || t.status !== 'APPROVED') return { ok: false, wamid: '', detail: explainMetaError(400, { code: 132001, message: `template name (${template}) does not exist in en` }) };
    if (to.endsWith('0000')) return { ok: false, wamid: '', detail: explainMetaError(400, { code: 131030, message: 'Recipient phone number not in allowed list' }) };
    return { ok: true, wamid: `wamid.DEMO${(g.__kclSent = (g.__kclSent ?? 0) + 1)}`, detail: 'accepted' };
  },
};
