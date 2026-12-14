// Owner actions on Managers, Shifts and Holidays, bulk edits of People, and correcting a Submissions record with a
// reason. Validates, writes only changed cells, returns Audit log rows. Never deletes (switched off with active = N).
// A manager title and a shift name are keys other tabs point at: save never changes them; rename (below) updates every
// row that points at them, then the key itself last, so a rename that fails part-way can simply be run again.
import { BadRequest, type LogEntry, type ModelWriter } from './checklistAdmin.ts';
import { key } from './metrics.ts';
import { DAYS, normalizePhone, parseDays } from './people.ts';
import type { Row, Snapshot } from './schema.ts';
import { compactDays } from './workbook.ts';

type Tab = Parameters<ModelWriter['updateMany']>[0];
const fail = (m: string): never => { throw new BadRequest(m); };
const ACTIONS = new Set(['manager.save', 'manager.active', 'shift.save', 'shift.active', 'holiday.save', 'holiday.active',
  'people.bulk', 'submission.correct', 'shift.rename', 'manager.rename']);
export const isSetupAction = (a: unknown): boolean => typeof a === 'string' && ACTIONS.has(a);

const str = (v: unknown, name: string, max: number, re?: RegExp): string => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v == null ? '' : fail(`${name} must be text`);
  if (s.length > max) fail(`${name} is too long (max ${max})`);
  if (s && re && !re.test(s)) fail(`${name} is not valid`);
  return s;
};
const yn = (v: unknown) => (v === false || v === 'N' ? 'N' : 'Y');
const off = (r: Row) => ['n', 'no'].includes(key(r.active));
const without = (o: Record<string, string>, k: string) => Object.fromEntries(Object.entries(o).filter(([f]) => f !== k));
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const hhmm = (v: unknown, name: string, required: boolean): string => {
  const s = str(v, name, 5);
  if (!s) return required ? fail(`${name} is required (HH:mm, 24-hour)`) : '';
  if (!TIME.test(s)) fail(`${name} must be a 24-hour time like 09:00 or 17:30`);
  return s.padStart(5, '0');
};

/** Only the cells that changed are written, each with its own Audit log row. */
async function patch(w: ModelWriter, tab: Tab, where: (r: Row) => boolean, old: Row, next: Record<string, string>,
  action: string, target: string): Promise<LogEntry[]> {
  const changed = Object.keys(next).filter(f => (old[f] ?? '') !== next[f]);
  if (!changed.length) fail('Nothing changed');
  await w.updateMany(tab, [{ where, patch: Object.fromEntries(changed.map(f => [f, next[f]])) }]);
  return changed.map(f => ({ action, target, field: f, old_value: old[f] ?? '', new_value: next[f] }));
}
async function toggle(w: ModelWriter, tab: Tab, where: (r: Row) => boolean, old: Row | undefined, b: Record<string, unknown>,
  what: string, target: string): Promise<LogEntry[]> {
  if (!old) return fail(`${what} ${target} not found`);
  const active = b.active ? 'Y' : 'N';
  if ((off(old) ? 'N' : 'Y') === active) fail(`Already ${active === 'Y' ? 'on' : 'off'}`);
  await w.updateMany(tab, [{ where, patch: { active } }]);
  return [{ action: `${what.toLowerCase()}.${active === 'Y' ? 'enable' : 'disable'}`, target, field: 'active', old_value: old.active ?? '', new_value: active }];
}

/** "All", or shift names from Shifts. Returned in the Shifts spelling, comma-separated. */
function shiftList(v: unknown, snap: Pick<Snapshot, 'Shifts'>): string {
  const list = Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[,;/]+/);
  const names = snap.Shifts.map(s => s.shift).filter(Boolean);
  const picked = list.map(x => x.trim()).filter(Boolean);
  if (!picked.length || picked.some(x => key(x) === 'all')) return 'All';
  return picked.map(x => names.find(n => key(n) === key(x)) ?? fail(`Shift "${x}" is not in Shifts`)).join(', ');
}

const MANAGER_TITLE = /^[A-Za-z0-9 _.&()-]+$/;
export function validateManager(b: Record<string, unknown>, snap: Pick<Snapshot, 'Shifts'>): Record<string, string> {
  const raw = str(b.phone, 'WhatsApp number', 20), { phone } = normalizePhone(raw);
  if (raw && !phone) fail('WhatsApp number: 10-digit mobile number, or 91 and the number');
  const m = { title: str(b.title, 'Title', 100, MANAGER_TITLE), login_email: str(b.login_email, 'Login email', 200, /^[^\s@]+@[^\s@]+\.[^\s@]+$/).toLowerCase(),
    phone, gets_summary: yn(b.gets_summary), summary_shifts: shiftList(b.summary_shifts, snap) };
  if (!m.title) fail('Title is required, e.g. SCM Head');
  return m;
}

export function validateShift(b: Record<string, unknown>): Record<string, string> {
  const days = Array.isArray(b.working_days) ? b.working_days.map(String) : parseDays(String(b.working_days ?? ''));
  if (!days.length || days.some(d => !DAYS.includes(d))) fail('Pick at least one working day');
  const s = { shift: str(b.shift, 'Shift name', 40, /^[A-Za-z0-9 _-]+$/), start: hhmm(b.start, 'Start', true), end: hhmm(b.end, 'End', true),
    deadline: hhmm(b.deadline, 'Deadline', false), working_days: compactDays(DAYS.filter(d => days.includes(d))) };
  if (!s.shift) fail('Shift name is required, e.g. A or General');
  if (s.start === s.end) fail('Start and end cannot be the same time');
  return s;
}

/** "A, B" with `from` renamed to `to` (case ignored). "All" and lists without it come back unchanged. */
export function renameInList(list: string, from: string, to: string): string {
  if (!list || key(list) === 'all') return list;
  const parts = list.split(/\s*[,;/]\s*/).filter(Boolean);
  return parts.some(p => key(p) === key(from)) ? parts.map(p => (key(p) === key(from) ? to : p)).join(', ') : list;
}

type Edit = { where: (r: Row) => boolean; patch: Record<string, string> };
/** Rows in `rows` whose `col` changes under `fn`: one edit each (matched by sheet row) and one audit row each. */
function relink(rows: Row[], col: string, fn: (v: string) => string, action: string, label: (r: Row) => string): { edits: Edit[]; log: LogEntry[] } {
  const edits: Edit[] = [], log: LogEntry[] = [];
  for (const r of rows) {
    const v = r[col] ?? '', next = fn(v);
    if (next === v) continue;
    edits.push({ where: x => x._row === r._row && (x[col] ?? '') === v, patch: { [col]: next } });
    log.push({ action, target: label(r), field: col, old_value: v, new_value: next });
  }
  return { edits, log };
}

/** Fields bulk edit may set, the way the person form would (validatePerson tidies and checks them). */
export const BULK_FIELDS = ['role_id', 'shift_type', 'current_shift', 'weekly_off', 'reporting_manager', 'active'] as const;
const STATUSES = ['On time', 'Late', 'Not submitted'];
type PersonCheck = (input: Record<string, unknown>, snap: Snapshot) => Record<string, string>;

export async function applySetupAction(b: Record<string, unknown>, snap: Snapshot, w: ModelWriter, validatePerson: PersonCheck): Promise<LogEntry[]> {
  switch (b.action) {
    case 'manager.save': {
      const m = validateManager(b, snap), same = (r: Row) => key(r.title) === key(m.title);
      const old = snap.Managers.find(same);
      if (b.isNew) {
        if (old) fail(`A manager titled "${old.title}" already exists`);
        await w.appendRow('Managers', { ...m, active: 'Y' });
        return [{ action: 'manager.add', target: m.title, new_value: `phone ${m.phone || '–'}, summaries ${m.gets_summary === 'Y' ? m.summary_shifts : 'no'}` }];
      }
      if (!old) return fail(`Manager "${m.title}" not found`);
      return patch(w, 'Managers', same, old, without(m, 'title'), 'manager.edit', old.title); // title is a key: never changed here
    }
    case 'manager.active': {
      const t = str(b.title, 'Title', 100), old = snap.Managers.find(r => key(r.title) === key(t));
      return toggle(w, 'Managers', r => key(r.title) === key(t), old, b, 'Manager', old?.title ?? t);
    }
    case 'shift.save': {
      const s = validateShift(b), same = (r: Row) => key(r.shift) === key(s.shift);
      const old = snap.Shifts.find(same);
      if (b.isNew) {
        if (old) fail(`Shift "${old.shift}" already exists`);
        await w.appendRow('Shifts', { ...s, active: 'Y' });
        return [{ action: 'shift.add', target: s.shift, new_value: `${s.start}-${s.end}, deadline ${s.deadline || s.end}, ${s.working_days}` }];
      }
      if (!old) return fail(`Shift "${s.shift}" not found`);
      return patch(w, 'Shifts', same, old, without(s, 'shift'), 'shift.edit', old.shift); // people point at the name
    }
    case 'shift.active': {
      const n = str(b.shift, 'Shift', 40), old = snap.Shifts.find(r => key(r.shift) === key(n));
      if (old && !b.active) {
        const on = snap.Employees.filter(e => e.active === 'yes' && key(e.shift) === key(n)).length;
        if (on) fail(`${on} active ${on === 1 ? 'person is' : 'people are'} on shift ${old.shift}. Move them to another shift first.`);
      }
      return toggle(w, 'Shifts', r => key(r.shift) === key(n), old, b, 'Shift', old?.shift ?? n);
    }
    case 'holiday.save': {
      const date = str(b.date, 'Date', 10, /^\d{4}-\d{2}-\d{2}$/), name = str(b.name, 'Name', 100);
      const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date + 'T00:00:00Z')) && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date;
      if (!real) fail('Pick a real date');
      if (!name) fail('Give the holiday a name, e.g. Pongal');
      const same = (r: Row) => (r.date ?? '').slice(0, 10) === date, old = snap.Holidays.find(same);
      if (b.isNew) {
        if (old) fail(`${date} is already a holiday (${old.name})${off(old) ? ', switched off: switch it on instead' : ''}`);
        await w.appendRow('Holidays', { date, name, active: 'Y' });
        return [{ action: 'holiday.add', target: date, new_value: name }];
      }
      if (!old) return fail(`No holiday on ${date}`);
      return patch(w, 'Holidays', same, old, { name }, 'holiday.edit', date);
    }
    case 'holiday.active': {
      const date = str(b.date, 'Date', 10), old = snap.Holidays.find(r => (r.date ?? '').slice(0, 10) === date);
      return toggle(w, 'Holidays', r => (r.date ?? '').slice(0, 10) === date, old, b, 'Holiday', date);
    }
    case 'people.bulk': {
      const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))] : [];
      if (!ids.length) fail('Select at least one person');
      if (ids.length > 500) fail('At most 500 people at once');
      const set = (b.set ?? {}) as Record<string, unknown>;
      const fields = Object.keys(set).filter(f => (BULK_FIELDS as readonly string[]).includes(f));
      if (!fields.length || fields.length !== Object.keys(set).length) fail(`Bulk edit can set: ${BULK_FIELDS.join(', ')}`);
      const edits: { where: (r: Row) => boolean; patch: Record<string, string> }[] = [], log: LogEntry[] = [];
      for (const id of ids) { // every row is checked before anything is written: one bad row stops the whole edit
        const old = snap.People.find(r => key(r.employee_id) === key(id)) ?? fail(`Employee ${id} not found`);
        const next = validatePerson({ ...old, ...set }, snap);
        const changed = [...fields, ...(fields.includes('role_id') ? ['designation'] : [])].filter(f => (old[f] ?? '') !== next[f]);
        if (!changed.length) continue;
        edits.push({ where: r => key(r.employee_id) === key(id), patch: Object.fromEntries(changed.map(f => [f, next[f]])) });
        changed.forEach(f => log.push({ action: 'employee.bulk_edit', target: old.employee_id, field: f, old_value: old[f] ?? '', new_value: next[f] }));
      }
      if (!edits.length) fail('Nothing changed: the selected people already have these values');
      await w.updateMany('People', edits);
      return log;
    }
    case 'shift.rename': {
      const old = snap.Shifts.find(r => key(r.shift) === key(b.shift)) ?? fail(`Shift ${String(b.shift)} not found`);
      const to = str(b.to, 'New name', 40, /^[A-Za-z0-9 _-]+$/);
      if (!to) fail('Give the new name');
      if (key(old.shift) === 'general') fail('General cannot be renamed: everyone on a General shift type uses it by that name');
      if (key(to) === 'general') fail('General is the name for General-shift people; pick another name');
      if (snap.Shifts.some(r => r !== old && key(r.shift) === key(to))) fail(`Shift "${to}" already exists`);
      if (to === old.shift) fail('Nothing changed');
      const same = (v: string) => (key(v) === key(old.shift) ? to : v);
      const people = relink(snap.People, 'current_shift', same, 'employee.edit', r => r.employee_id);
      const tasks = relink(snap.Tasks, 'shifts', v => renameInList(v, old.shift, to), 'task.edit', r => r.task_id);
      const mgrs = relink(snap.Managers, 'summary_shifts', v => renameInList(v, old.shift, to), 'manager.edit', r => r.title);
      if (people.edits.length) await w.updateMany('People', people.edits);
      if (tasks.edits.length) await w.updateMany('Tasks', tasks.edits);
      if (mgrs.edits.length) await w.updateMany('Managers', mgrs.edits);
      await w.updateMany('Shifts', [{ where: r => r._row === old._row && r.shift === old.shift, patch: { shift: to } }]); // the key, last
      return [{ action: 'shift.rename', target: old.shift, field: 'shift', old_value: old.shift, new_value: to,
        reason: `${people.edits.length} people, ${tasks.edits.length} tasks, ${mgrs.edits.length} managers updated` },
        ...people.log, ...tasks.log, ...mgrs.log];
    }
    case 'manager.rename': {
      const old = snap.Managers.find(r => key(r.title) === key(b.title)) ?? fail(`Manager ${String(b.title)} not found`);
      const to = str(b.to, 'New title', 100, MANAGER_TITLE);
      if (!to) fail('Give the new title');
      if (snap.Managers.some(r => r !== old && key(r.title) === key(to))) fail(`A manager titled "${to}" already exists`);
      if (to === old.title) fail('Nothing changed');
      const same = (v: string) => (key(v) === key(old.title) ? to : v);
      const people = relink(snap.People, 'reporting_manager', same, 'employee.edit', r => r.employee_id);
      const logins = relink(snap.Users, 'manager_id', same, 'user.edit', r => r.email);
      if (people.edits.length) await w.updateMany('People', people.edits);
      if (logins.edits.length) await w.updateMany('Users', logins.edits);
      await w.updateMany('Managers', [{ where: r => r._row === old._row && r.title === old.title, patch: { title: to } }]); // the key, last
      return [{ action: 'manager.rename', target: old.title, field: 'title', old_value: old.title, new_value: to,
        reason: `${people.edits.length} people and ${logins.edits.length} logins updated` }, ...people.log, ...logins.log];
    }
    case 'submission.correct': {
      const reason = str(b.reason, 'Reason', 300);
      if (reason.length < 5) fail('Say why the record is being corrected (at least 5 characters)');
      const old = snap.Submissions.find(r => r._row === String(b.row)) ?? fail('Record not found');
      const status = STATUSES.find(s => key(s) === key(b.status)) ?? fail(`Status must be one of: ${STATUSES.join(', ')}`);
      const total = Number(old.tasks_total) || 0, done = Number(b.tasks_done);
      if (!Number.isInteger(done) || done < 0 || (total > 0 && done > total)) fail(`Tasks done must be a whole number from 0 to ${total || 'the total'}`);
      // source "corrected": the bot never rescores or overwrites it, and it counts as submitted (no more reminders).
      const entries = await patch(w, 'Submissions', r => r._row === old._row && r.employee_id === old.employee_id && r.date === old.date,
        old, { status, tasks_done: String(done), source: 'corrected' }, 'record.correct', `${old.employee_id} ${(old.date ?? '').slice(0, 10)}`);
      return entries.map(e => ({ ...e, reason }));
    }
    default: return fail('Unknown action');
  }
}
