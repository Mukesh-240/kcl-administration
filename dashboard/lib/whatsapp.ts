// WhatsApp settings, the bot's send rules, and delivery statuses. Secrets (access token, app secret, webhook verify
// token) are sealed (lib/secret.ts) and kept in Supabase wa_config (RLS on, no policies: only the service role reads
// it). Only their last 4 characters ever leave the server. Statuses from Meta's webhook go to Supabase wa_status.
// The live/dry-run switch is Settings.whatsapp_mode and the pause switch Settings.whatsapp_paused: the bot reads both.
// DEMO_MODE keeps all of this in memory and talks to fakeMeta, never to Meta.
import { createHash, timingSafeEqual } from 'node:crypto';
import { fakeMeta, laterStatus, realMeta, type Conn, type MetaApi, type StatusUpdate } from './meta.ts';
import { KINDS, type Kind } from './reminders.ts';
import { seal, unseal } from './secret.ts';
import { BOT_FRESH_MS, plainDbError } from './waSetup.ts';
export { BOT_FRESH_MS };

const DEMO = process.env.DEMO_MODE === 'true';

export type WaConfig = {
  phone_id: string; waba_id: string; api_version: string; language: string;
  token_enc: string; token_hint: string; app_secret_enc: string; app_secret_hint: string; verify_token_enc: string; verify_token_hint: string;
  saved_at: string; tested_at: string | null; tested_to: string | null; bot_seen_at: string | null;
};
export type WaInput = { phone_id: string; waba_id: string; api_version: string; language: string; token: string; app_secret: string; verify_token: string };
export type StatusRow = { wamid: string; status: string; at: string; error: string };

export const MODE_KEY = 'whatsapp_mode';
const LANG_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/;
export const meta: MetaApi = DEMO ? fakeMeta : realMeta;

/** Live needs: a test accepted since the last save, and the bot heard from recently (so its send path works). */
export function goLiveBlocker(c: WaConfig | null, now = Date.now(), demo = DEMO): string {
  if (!c?.token_enc) return 'Save the WhatsApp settings first';
  if (!(c.tested_at && c.tested_at >= c.saved_at)) return 'Send a test message that Meta accepts first';
  if (!demo && (!c.bot_seen_at || now - Date.parse(c.bot_seen_at) > BOT_FRESH_MS)) {
    return 'The bot has not reached the dashboard in the last 2 hours: set BOT_URL and BOT_SECRET in its Script Properties';
  }
  return '';
}

/** Checks the settings form. A blank secret keeps the stored one (only if there is one). */
export function checkInput(b: Record<string, unknown>, stored: WaConfig | null): WaInput {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const out = { phone_id: s(b.phone_id), waba_id: s(b.waba_id), api_version: s(b.api_version), language: s(b.language),
    token: s(b.token), app_secret: s(b.app_secret), verify_token: s(b.verify_token) };
  if (!/^\d{5,25}$/.test(out.phone_id)) throw new Error('Phone number ID is the long number from Meta (digits only)');
  if (!/^\d{5,25}$/.test(out.waba_id)) throw new Error('WhatsApp Business Account ID (WABA ID) is a long number from Meta (digits only)');
  if (!/^v\d{1,2}\.\d$/.test(out.api_version)) throw new Error('API version looks like v21.0');
  if (!LANG_RE.test(out.language)) throw new Error('Template language is a code like en or en_US, as in Meta');
  if (!out.token && !stored?.token_enc) throw new Error('Paste the access token');
  if (out.token && !/^[A-Za-z0-9_-]{20,1000}$/.test(out.token)) throw new Error('The access token has unexpected characters');
  if (out.app_secret && !/^[A-Za-z0-9]{16,128}$/.test(out.app_secret)) throw new Error('The app secret is letters and digits (Meta app → Settings → Basic)');
  if (out.verify_token && !/^[A-Za-z0-9_-]{12,200}$/.test(out.verify_token)) throw new Error('The webhook verify token must be 12+ letters, digits, - or _');
  return out;
}

/** Constant-time check of the bot's bearer secret. */
export function botAuthorized(header: string | null, secret = process.env.BOT_SECRET ?? ''): boolean {
  if (secret.length < 32 || !header?.startsWith('Bearer ')) return false;
  const h = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(h(header.slice(7)), h(secret));
}

/**
 * A bot message: a kind the bot sends, a template the owner chose for that kind (see allowedTemplates in
 * lib/reminders.ts), exactly that kind's number of short parameters, to a 91 + 10-digit number.
 */
export function checkBotMessage(b: Record<string, unknown>, allowed: Map<string, Set<Kind>>): { to: string; template: string; params: string[]; kind: Kind } {
  const to = typeof b.to === 'string' ? b.to : '', template = typeof b.template === 'string' ? b.template : '';
  const kind = (typeof b.kind === 'string' && b.kind in KINDS && b.kind !== 'test' ? b.kind : '') as Kind | '';
  const params = Array.isArray(b.params) ? b.params.map(p => String(p ?? '').replace(/\s+/g, ' ').trim()) : [];
  if (!/^91[6-9]\d{9}$/.test(to)) throw new Error('to must be 91 and a 10-digit mobile number');
  if (!kind) throw new Error('kind is not one the bot sends');
  if (!allowed.get(template)?.has(kind)) throw new Error(`${template} is not the template chosen for ${kind}`);
  if (params.length !== KINDS[kind].params) throw new Error(`${kind} messages take ${KINDS[kind].params} parameters`);
  if (params.some(p => !p || p.length > 1000)) throw new Error('each parameter must be 1 to 1000 characters');
  return { to, template, params, kind };
}

// ---------- storage: Supabase on the server, memory in demo ----------
type Store = {
  load(): Promise<WaConfig | null>;
  write(row: Partial<WaConfig>, insert: boolean): Promise<void>;
  statuses(): Promise<Map<string, StatusRow>>;
  putStatuses(rows: StatusUpdate[]): Promise<void>;
};

function sb(table: string): { url: string; headers: Record<string, string> } {
  const url = process.env.SUPABASE_URL, k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !k) throw new Error(plainDbError('config'));
  return { url: `${url.replace(/\/$/, '')}/rest/v1/${table}`, headers: { apikey: k, Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' } };
}
/** Supabase over REST. Any failure becomes plain words with what to do (lib/waSetup.ts), never the raw error. */
async function call(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try { res = await fetch(url, { ...init, cache: 'no-store' }); } catch { throw new Error(plainDbError('network')); }
  if (!res.ok) throw new Error(plainDbError(res.status, ((await res.json().catch(() => ({}))) as { code?: string }).code));
  return res;
}

/** Merges webhook updates into the current statuses: the furthest status wins, whatever order they arrive in. */
export function mergeStatuses(have: Map<string, string>, updates: StatusUpdate[]): StatusRow[] {
  const best = new Map(have), out = new Map<string, StatusRow>();
  for (const u of updates) {
    const status = laterStatus(best.get(u.wamid), u.status);
    best.set(u.wamid, status);
    if (status === u.status) out.set(u.wamid, { wamid: u.wamid, status, at: u.at, error: u.error });
  }
  return [...out.values()];
}

const supabaseStore: Store = {
  async load() {
    const { url, headers } = sb('wa_config');
    return ((await (await call(url + '?id=eq.1&select=*', { headers })).json()) as WaConfig[])[0] ?? null;
  },
  async write(row, insert) {
    const { url, headers } = sb('wa_config');
    await call(insert ? url : url + '?id=eq.1', { method: insert ? 'POST' : 'PATCH', headers, body: JSON.stringify(insert ? { id: 1, ...row } : row) });
  },
  async statuses() { // ponytail: newest 5000 rows, about a month of KCL's traffic; page by date if the log ever needs more
    const { url, headers } = sb('wa_status');
    const rows = (await (await call(url + '?select=wamid,status,at,error&order=at.desc&limit=5000', { headers })).json()) as StatusRow[];
    return new Map(rows.map(r => [r.wamid, r]));
  },
  async putStatuses(updates) {
    if (!updates.length) return;
    const { url, headers } = sb('wa_status');
    const ids = [...new Set(updates.map(u => u.wamid.replace(/[^A-Za-z0-9.=_-]/g, '')))];
    const have = (await (await call(`${url}?select=wamid,status&wamid=in.(${ids.map(i => `"${i}"`).join(',')})`, { headers })).json()) as StatusRow[];
    const rows = mergeStatuses(new Map(have.map(r => [r.wamid, r.status])), updates);
    if (rows.length) await call(url + '?on_conflict=wamid', { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify(rows) });
  },
};

const mem = globalThis as unknown as { __kclWa?: WaConfig | null; __kclWaStatus?: Map<string, StatusRow> };
// Demo starts with settings saved but never tested, so Go live is locked until a test, as on a real first day.
const DEMO_CONFIG: WaConfig = { phone_id: '109876543210987', waba_id: '209876543210987', api_version: 'v21.0', language: 'en',
  token_enc: 'demo.EAAGdemoTokenForTheKclDashboardA9f2', token_hint: '…A9f2', app_secret_enc: 'demo.0123456789abcdef0123456789ab7c1e',
  app_secret_hint: '…7c1e', verify_token_enc: '', verify_token_hint: '', saved_at: '2026-12-01T09:00:00.000Z', tested_at: null, tested_to: null, bot_seen_at: null };
async function demoStatusMap(): Promise<Map<string, StatusRow>> {
  if (!mem.__kclWaStatus) {
    const { demoStore: sheet, demoStatuses } = await import('./demo.ts');
    mem.__kclWaStatus = new Map(demoStatuses((await sheet.readAll()).Messages).map(r => [r.wamid, r]));
  }
  return mem.__kclWaStatus;
}
const demoStore: Store = {
  async load() { return mem.__kclWa === undefined ? (mem.__kclWa = DEMO_CONFIG) : mem.__kclWa; },
  async write(row) { mem.__kclWa = { ...(mem.__kclWa ?? DEMO_CONFIG), ...row }; },
  async statuses() { return new Map(await demoStatusMap()); },
  async putStatuses(updates) {
    const m = await demoStatusMap();
    mergeStatuses(new Map([...m].map(([k, v]) => [k, v.status])), updates).forEach(r => m.set(r.wamid, r));
  },
};

export const waStore: Store = DEMO ? demoStore : supabaseStore;
// Demo has no WA_ENC_KEY and nothing real to protect: its values live only in this process's memory.
const lock = (s: string) => (DEMO ? 'demo.' + s : seal(s));
const open = (s: string) => (DEMO ? s.replace(/^demo\./, '') : unseal(s));
const hint = (s: string) => '…' + s.slice(-4);

export const loadConfig = (): Promise<WaConfig | null> => waStore.load();
export const markBotSeen = (): Promise<void> => waStore.write({ bot_seen_at: new Date().toISOString() }, false);
export const markTested = (to: string): Promise<void> => waStore.write({ tested_at: new Date().toISOString(), tested_to: to }, false);

/** Saves settings; new secrets are sealed first. Clears the last test, so live needs a new one. Returns what changed. */
export async function saveConfig(input: WaInput, old: WaConfig | null): Promise<{ field: string; old_value: string; new_value: string }[]> {
  const row: Partial<WaConfig> = { phone_id: input.phone_id, waba_id: input.waba_id, api_version: input.api_version, language: input.language,
    saved_at: new Date().toISOString(), tested_at: null, tested_to: null };
  const changes: { field: string; old_value: string; new_value: string }[] = (['phone_id', 'waba_id', 'api_version', 'language'] as const)
    .filter(f => (old?.[f] ?? '') !== input[f])
    .map(f => ({ field: f, old_value: old?.[f] ?? '', new_value: input[f] }));
  for (const [f, enc, h] of [['token', 'token_enc', 'token_hint'], ['app_secret', 'app_secret_enc', 'app_secret_hint'],
    ['verify_token', 'verify_token_enc', 'verify_token_hint']] as const) {
    if (!input[f]) continue;
    row[enc] = lock(input[f]);
    row[h] = hint(input[f]);
    changes.push({ field: f, old_value: old?.[h] ?? '', new_value: hint(input[f]) }); // last 4 only, never the secret
  }
  await waStore.write(row, !old);
  return changes;
}

/** Connection details for Meta, token unsealed for this call only. */
export function conn(c: WaConfig): Conn {
  return { api_version: c.api_version, phone_id: c.phone_id, waba_id: c.waba_id, language: c.language, token: open(c.token_enc) };
}
export const appSecret = (c: WaConfig | null): string => (c?.app_secret_enc ? open(c.app_secret_enc) : '');
export const verifyToken = (c: WaConfig | null): string => (c?.verify_token_enc ? open(c.verify_token_enc) : '');

/** What the panel may see: never a secret, only whether it is set and its last 4 characters. */
export function publicConfig(c: WaConfig | null) {
  return { configured: !!c?.token_enc, phone_id: c?.phone_id ?? '', waba_id: c?.waba_id ?? '', api_version: c?.api_version || 'v21.0',
    language: c?.language || 'en', token_hint: c?.token_hint ?? '', app_secret_hint: c?.app_secret_hint ?? '', verify_token_hint: c?.verify_token_hint ?? '',
    saved_at: c?.saved_at ?? '', tested_at: c?.tested_at ?? '', tested_to: c?.tested_to ?? '', bot_seen_at: c?.bot_seen_at ?? '' };
}
