// Google Sheets over REST as the kcl-dashboard service account. One batchGet per refresh, cached for CACHE_SECONDS.
// Hosted (Netlify): GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY, set as secret env vars, never in a file.
// Locally without them: gcloud auth application-default login --impersonate-service-account=kcl-dashboard@kcl-checklist.iam.gserviceaccount.com
import { GoogleAuth, JWT } from 'google-auth-library';
import { feedbackViews } from './metrics.ts';
import { employeesView } from './people.ts';
import { DATE_COLS, FEEDBACK_TABS, NUMBER_COLS, SERIAL_DATE_COLS, TABS, TAB_NAMES, TIME_COLS, type Row, type Snapshot, type TabName } from './schema.ts';
import { normDate, normTime } from './time.ts';

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets/';
const TTL_MS = Number(process.env.CACHE_SECONDS || 20) * 1000;

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
let client: Promise<{ request: JWT['request'] }> | undefined;
const getClient = () => (client ??= process.env.GOOGLE_PRIVATE_KEY
  ? Promise.resolve(new JWT({ email: env('GOOGLE_SERVICE_ACCOUNT_EMAIL'), key: env('GOOGLE_PRIVATE_KEY').replace(/\\n/g, '\n'), scopes: SCOPES }))
  : new GoogleAuth({ scopes: SCOPES }).getClient());
// The live sheet is touched only when ALLOW_LIVE_SHEET=yes (set on Netlify at cutover). Local runs and tests use a
// copy: even a first read adds missing tabs and columns, so pointing at the live sheet by mistake must fail loudly.
export const LIVE_SHEET_ID = '1RssSV2BLruXRn22SWFZKxruui3bLJZYrqh1zlnhFjjQ';
export function checkTarget(sheetId: string, allow = process.env.ALLOW_LIVE_SHEET): void {
  if (sheetId === LIVE_SHEET_ID && allow !== 'yes') {
    throw new Error('SHEET_ID is the LIVE sheet and ALLOW_LIVE_SHEET is not "yes": refusing to read or write it. Use the copy (npm run dev:copy).');
  }
}

async function api<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', data?: unknown, sheetId = env('SHEET_ID')): Promise<T> {
  checkTarget(sheetId);
  try {
    const res = await (await getClient()).request<T>({ url: BASE + sheetId + path, method, data });
    return res.data;
  } catch (e) {
    const err = e as { response?: { data?: { error?: { message?: string } } }; message?: string };
    throw new Error(`Google Sheets: ${err.response?.data?.error?.message ?? err.message ?? 'request failed'}`);
  }
}

const q = (tab: string) => `'${tab.replace(/'/g, "''")}'`;
const enc = encodeURIComponent;
const col = (n: number): string => (n > 26 ? col(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

/** Rows as objects keyed by the sheet's own header row. Dates/times normalised; blank rows dropped. */
export function toRows(values: unknown[][]): Row[] {
  const [head = [], ...rest] = values;
  const h = head.map(x => String(x ?? '').trim());
  return rest
    .map((r, i) => {
      const o: Row = { _row: String(i + 2) };
      h.forEach((k, j) => {
        if (!k) return;
        const v = r[j];
        o[k] = DATE_COLS.has(k) ? normDate(v) : TIME_COLS.has(k) ? normTime(v) : v == null ? '' : String(v);
      });
      return o;
    })
    .filter(o => Object.entries(o).some(([k, v]) => k !== '_row' && v !== ''));
}

// Adds missing tabs and missing header columns (appended to the right). Never deletes anything.
let schema: Promise<Map<string, number>> | null = null;
function ensureSchema(): Promise<Map<string, number>> {
  schema ??= (async () => {
    type Meta = { sheets: { properties: { title: string; sheetId: number } }[] };
    const meta = await api<Meta>('?fields=sheets.properties(title,sheetId)');
    const ids = new Map(meta.sheets.map(s => [s.properties.title, s.properties.sheetId]));
    const missing = TAB_NAMES.filter(t => !ids.has(t));
    if (missing.length) {
      const r = await api<{ replies: { addSheet: Meta['sheets'][0] }[] }>(':batchUpdate', 'POST', {
        requests: missing.map(title => ({ addSheet: { properties: { title } } })),
      });
      r.replies.forEach(x => ids.set(x.addSheet.properties.title, x.addSheet.properties.sheetId));
    }
    const heads = await api<{ valueRanges: { values?: unknown[][] }[] }>(
      '/values:batchGet?' + TAB_NAMES.map(t => 'ranges=' + enc(q(t) + '!1:1')).join('&'));
    const data = TAB_NAMES.flatMap((t, i) => {
      const have = (heads.valueRanges[i].values?.[0] ?? []).map(x => String(x).trim());
      const add = TABS[t].filter(c => !have.includes(c));
      return add.length ? [{ range: `${q(t)}!${col(have.length + 1)}1`, values: [add] }] : [];
    });
    if (data.length) await api('/values:batchUpdate', 'POST', { valueInputOption: 'RAW', data });
    return ids;
  })().catch(e => { schema = null; throw e; });
  return schema;
}

let cache: { at: number; data: Snapshot } | null = null;
let inflight: Promise<Snapshot> | null = null;
let generation = 0; // bumped on every write so an older in-flight read can't refill the cache

async function batchRows(tabs: string[], sheetId?: string): Promise<Row[][]> {
  const ranges = tabs.map(t => 'ranges=' + enc(q(t))).join('&');
  const res = await api<{ valueRanges: { values?: unknown[][] }[] }>(
    `/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`, 'GET', undefined, sheetId);
  return res.valueRanges.map(v => toRows(v.values ?? []));
}

/** Main sheet tabs + the separate feedback sheet (read-only; skipped while FEEDBACK_SHEET_ID is unset). */
async function load(): Promise<Snapshot> {
  await ensureSchema();
  const fbId = process.env.FEEDBACK_SHEET_ID;
  const [main, fb] = await Promise.all([
    batchRows(TAB_NAMES),
    fbId ? batchRows(Object.keys(FEEDBACK_TABS), fbId) : Promise.resolve([[], []]),
  ]);
  const [Review, employeeFeedback] = fb;
  const tabs = Object.fromEntries(TAB_NAMES.map((t, i) => [t, main[i]])) as Record<TabName, Row[]>;
  return { ...tabs, Employees: employeesView(tabs), ...feedbackViews(employeeFeedback), Review };
}

/**
 * Reads the named tabs as they are, never creating anything. Null when a tab is missing.
 * For the workbook import, which must not touch a sheet before it is approved.
 */
export async function readTabsRaw(tabs: TabName[], sheetId?: string): Promise<Record<string, Row[]> | null> {
  type Meta = { sheets: { properties: { title: string } }[] };
  const have = new Set((await api<Meta>('?fields=sheets.properties(title)', 'GET', undefined, sheetId)).sheets.map(s => s.properties.title));
  if (tabs.some(t => !have.has(t))) return null;
  const rows = await batchRows(tabs, sheetId);
  return Object.fromEntries(tabs.map((t, i) => [t, rows[i]]));
}

/** Appends many rows in one call, by header name. RAW, like every write here. */
export async function appendRows(tab: TabName, objs: Record<string, string>[], sheetId?: string): Promise<void> {
  if (!objs.length) return;
  const r = await api<{ values?: unknown[][] }>(`/values/${enc(q(tab) + '!1:1')}`, 'GET', undefined, sheetId);
  const head = (r.values?.[0] ?? []).map(x => String(x).trim());
  await api(`/values/${enc(q(tab) + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST',
    { values: objs.map(o => rowValues(tab, head, o)) }, sheetId);
  invalidate();
}

export async function readAll(fresh = false): Promise<Snapshot> {
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return cache.data;
  if (!fresh && inflight) return inflight;
  const gen = generation;
  const p = load().then(data => {
    if (gen === generation) cache = { at: Date.now(), data };
    return data;
  });
  if (!fresh) inflight = p.finally(() => { inflight = null; });
  return p;
}

function invalidate() { generation++; cache = null; inflight = null; }

async function header(tab: TabName): Promise<string[]> {
  const r = await api<{ values?: unknown[][] }>(`/values/${enc(q(tab) + '!1:1')}`);
  return (r.values?.[0] ?? []).map(x => String(x).trim());
}

/**
 * The value to send for one cell. RAW stores a string as text, so number columns get a number (23, not '23) and date
 * columns a Sheets serial (2026-12-25 -> 46381). Anything else, or a value that is not a clean number/date, stays text.
 */
export function cellValue(tab: TabName, col: string, v: string): string | number {
  const s = String(v ?? '').trim();
  if (NUMBER_COLS[tab]?.includes(col) && /^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  const d = SERIAL_DATE_COLS[tab]?.includes(col) && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (d) return Date.UTC(+d[1], +d[2] - 1, +d[3]) / 86400000 + 25569;
  return v ?? '';
}
const rowValues = (tab: TabName, head: string[], obj: Record<string, string>) => head.map(h => cellValue(tab, h, obj[h] ?? ''));

// All writes use RAW so text like "+91…" or "=…" is stored as typed, never parsed as a formula.
export async function appendRow(tab: TabName, obj: Record<string, string>): Promise<void> {
  await ensureSchema();
  const head = await header(tab);
  await api(`/values/${enc(q(tab) + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST',
    { values: [rowValues(tab, head, obj)] });
  invalidate();
}

/** Writes only the given cells of the first matching row; other cells are untouched. */
export async function updateWhere(tab: TabName, where: (r: Row) => boolean, patch: Record<string, string>): Promise<void> {
  await updateMany(tab, [{ where, patch }]);
}

/** Several row patches in one read and one write. Each `where` picks the first matching row; none may be missing. */
export async function updateMany(tab: TabName, edits: { where: (r: Row) => boolean; patch: Record<string, string> }[]): Promise<void> {
  if (!edits.length) return;
  await ensureSchema();
  const [rows, head] = await Promise.all([readAll(true).then(s => s[tab]), header(tab)]);
  const data = edits.flatMap(({ where, patch }) => {
    const row = rows.find(where);
    if (!row) throw new Error(`Row not found in ${tab}`);
    return Object.entries(patch).map(([k, v]) => {
      const j = head.indexOf(k);
      if (j < 0) throw new Error(`Column ${k} missing in ${tab}`);
      return { range: `${q(tab)}!${col(j + 1)}${row._row}`, values: [[cellValue(tab, k, v)]] };
    });
  });
  await api('/values:batchUpdate', 'POST', { valueInputOption: 'RAW', data });
  invalidate();
}
