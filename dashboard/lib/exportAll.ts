// "Download all data": the snapshot -> one workbook, a tab per subject, names next to IDs, newest first.
// Pure (no I/O). Only the tabs listed here are exported: Users and Settings (logins, tokens, keys) never are, and any
// Audit log value about a token, secret or password is blanked as well.
import { isOn } from './checklists.ts';
import { key } from './metrics.ts';
import type { Row, Snapshot } from './schema.ts';
import { asDate, type Cell, type SheetSpec } from './xlsx.ts';

export type DateRange = { from?: string; to?: string }; // yyyy-MM-dd, inclusive; blank = open
const num = (v: string | undefined): Cell => (/^-?\d+(\.\d+)?$/.test(String(v ?? '').trim()) ? Number(v) : v ?? '');
const day = (v: string | undefined) => String(v ?? '').slice(0, 10);
const SECRET = /token|secret|password|app_key|private/i;
const LOGIN = /^(login|user)\./i; // who can sign in, lockouts, password resets: login data, left out
type Col = [string, (r: Row) => Cell];

function table(name: string, rows: Row[], cols: Col[]): SheetSpec {
  return { name, head: cols.map(c => c[0]), rows: rows.map(r => cols.map(c => c[1](r))) };
}

export function exportSheets(s: Snapshot, range: DateRange, meta: { by: string; at: string }): SheetSpec[] {
  const inRange = (d: string | undefined) => (!range.from || day(d) >= range.from) && (!range.to || day(d) <= range.to);
  const newest = (f: string) => (a: Row, b: Row) => String(b[f] ?? '').localeCompare(String(a[f] ?? ''));
  const people = new Map(s.Employees.map(e => [key(e.employee_id), e]));
  const nameOf = (r: Row, f = 'employee_id') => people.get(key(r[f]))?.name ?? '';
  const roleOf = (r: Row) => people.get(key(r.employee_id))?.designation ?? '';
  const who: Col[] = [['employee_id', r => r.employee_id ?? ''], ['name', r => nameOf(r)], ['role', r => roleOf(r)]];
  const tasks = new Map(s.Tasks.map(t => [key(t.task_id), t]));
  const lists = new Map(s.Checklists.map(c => [key(c.checklist_id), c]));
  const roles = new Map(s.Roles.map(r => [key(r.role_id), r.name]));

  const subs = s.Submissions.filter(r => inRange(r.date)).sort((a, b) => newest('date')(a, b) || nameOf(a).localeCompare(nameOf(b)));
  const responses = s.Responses.filter(r => inRange(r.shift_date)).sort(newest('timestamp'));
  const details = responses.flatMap(r => {
    const ids = (v: string | undefined) => String(v ?? '').split(/,\s*/).map(x => x.trim()).filter(Boolean);
    return [...ids(r.tasks_ticked).map(id => ({ id, result: 'Done' })), ...ids(r.tasks_missed).map(id => ({ id, result: 'Missed' }))]
      .map(({ id, result }) => {
        const t = tasks.get(key(id));
        return { ...r, task_id: id, task: t?.task ?? '', checklist: lists.get(key(t?.checklist_id))?.name ?? '', result } as Row;
      });
  });
  const feedback = ([
    ...s.OtherWork.map(r => ({ ...r, kind: 'Extra work', text: r.work })),
    ...s.Feedback.map(r => ({ ...r, kind: 'Feedback', text: r.suggestion })),
    ...s.Review.map(r => ({ timestamp: r.Timestamp, employee_id: '', reviewer: `${r.Name ?? ''} (${r.Role ?? ''})`, kind: 'Dashboard review', rating: r.Rating,
      text: [['What works', r['What works']], ['What to change', r['What to change']], ['Missing', r['Missing feature']]].filter(x => x[1]).map(x => `${x[0]}: ${x[1]}`).join(' | ') })),
  ] as Row[]).filter(r => inRange(r.timestamp)).sort(newest('timestamp'));
  const messages = s.Messages.filter(r => inRange(r.timestamp)).sort(newest('timestamp'));
  const audit = s['Audit log'].filter(r => inRange(r.timestamp) && !LOGIN.test(r.action ?? '')).sort(newest('timestamp'))
    .map(r => (SECRET.test(`${r.target} ${r.field}`) ? { ...r, old_value: r.old_value ? '[hidden]' : '', new_value: r.new_value ? '[hidden]' : '' } : r));
  const roleNames = (checklistId: string) => s.Assignments.filter(a => key(a.checklist_id) === key(checklistId) && isOn(a))
    .map(a => roles.get(key(a.role_id)) ?? a.role_id).join(', ');
  const status = (v: string) => subs.filter(r => key(r.status) === key(v)).length;
  const listName = (r: Row) => String(lists.get(key(r.checklist_id))?.name ?? '');

  const sheets = [
    table('Employees', [...s.Employees].sort((a, b) => a.employee_id.localeCompare(b.employee_id, undefined, { numeric: true })), [
      ['employee_id', r => r.employee_id], ['name', r => r.name ?? ''], ['phone', r => r.phone ?? ''], ['role', r => r.designation ?? ''],
      ['role_id', r => r.role_id ?? ''], ['department', r => r.department ?? ''], ['shift_type', r => r.shift_type ?? ''],
      ['current_shift', r => r.current_shift ?? ''], ['shift', r => r.shift ?? ''], ['deadline', r => r.deadline ?? ''],
      ['weekly_off', r => r.weekly_off ?? ''], ['night_eligible', r => r.night_eligible ?? ''], ['reporting_manager', r => r.reporting_manager ?? ''],
      ['active', r => r.active ?? ''], ['reminders', r => (r.untracked ? `off: ${r.untracked}` : 'on')], ['tasks', r => num(r.tasks_total)],
      ['person_tab', r => r.tab ?? ''], ['updated_at', r => asDate(r.updated_at ?? '')]]),
    table('Checklists and tasks', [...s.Tasks].sort((a, b) => listName(a).localeCompare(listName(b)) || Number(a.order) - Number(b.order)), [
      ['checklist_id', r => r.checklist_id ?? ''], ['checklist', listName], ['roles', r => roleNames(r.checklist_id)],
      ['task_id', r => r.task_id ?? ''], ['order', r => num(r.order)], ['task', r => r.task ?? ''], ['frequency', r => r.frequency ?? ''],
      ['shifts', r => r.shifts ?? ''], ['mandatory', r => r.mandatory ?? ''], ['task_active', r => r.active ?? ''],
      ['checklist_active', r => lists.get(key(r.checklist_id))?.active ?? '']]),
    table('Submissions', subs, [['date', r => asDate(day(r.date))], ...who, ['shift', r => r.shift ?? ''], ['status', r => r.status ?? ''],
      ['tasks_done', r => num(r.tasks_done)], ['tasks_total', r => num(r.tasks_total)], ['submitted_at', r => r.submitted_at ?? ''], ['source', r => r.source ?? '']]),
    table('Task details', details, [['shift_date', r => asDate(day(r.shift_date))], ...who, ['checklist', r => r.checklist], ['task_id', r => r.task_id],
      ['task', r => r.task], ['result', r => r.result], ['submitted', r => asDate(r.timestamp ?? '')], ['reason', r => r.reason ?? '']]),
    table('Extra work and feedback', feedback, [['timestamp', r => asDate(r.timestamp ?? '')], ['employee_id', r => r.employee_id ?? ''],
      ['name', r => nameOf(r) || r.reviewer || ''], ['role', r => roleOf(r)], ['type', r => r.kind], ['rating', r => num(r.rating)], ['text', r => r.text ?? '']]),
    table('Shifts', s.Shifts, [['shift', r => r.shift ?? ''], ['start', r => r.start ?? ''], ['end', r => r.end ?? ''], ['deadline', r => r.deadline ?? ''],
      ['working_days', r => r.working_days ?? ''], ['active', r => r.active ?? ''],
      ['people', r => s.Employees.filter(e => e.active === 'yes' && key(e.shift) === key(r.shift)).length]]),
    table('Holidays', [...s.Holidays].sort(newest('date')), [['date', r => asDate(day(r.date))], ['name', r => r.name ?? ''], ['active', r => r.active ?? '']]),
    table('Managers', s.Managers, [['title', r => r.title ?? ''], ['phone', r => r.phone ?? ''],
      ['gets_summary', r => r.gets_summary ?? ''], ['summary_shifts', r => r.summary_shifts ?? ''], ['active', r => r.active ?? ''],
      ['people', r => s.Employees.filter(e => e.active === 'yes' && key(e.reporting_manager) === key(r.title)).length]]),
    table('Messages', messages, [['timestamp', r => asDate(r.timestamp ?? '')], ...who, ['type', r => r.type ?? ''], ['message', r => r.message ?? ''],
      ['delivery_status', r => r.delivery_status ?? ''], ['to', r => r.to ?? ''], ['template', r => r.template ?? ''], ['params', r => r.params ?? ''],
      ['rule_id', r => r.rule_id ?? ''], ['wamid', r => r.wamid ?? '']]),
    table('Audit log', audit, [['timestamp', r => asDate(r.timestamp ?? '')], ['email', r => r.email ?? ''], ['action', r => r.action ?? ''],
      ['target', r => r.target ?? ''], ['target_name', r => (people.has(key(r.target)) ? nameOf(r, 'target') : '')], ['field', r => r.field ?? ''],
      ['old_value', r => r.old_value ?? ''], ['new_value', r => r.new_value ?? ''], ['reason', r => r.reason ?? '']]),
  ];
  const label = range.from || range.to ? `${range.from || 'start'} to ${range.to || 'today'}` : 'All dates';
  const summary: Cell[][] = [
    ['Downloaded', asDate(meta.at)], ['Downloaded by', meta.by], ['Date range', label],
    ['Date range applies to', 'Submissions, Task details, Extra work and feedback, Messages, Audit log'],
    ['Active employees', s.Employees.filter(e => e.active === 'yes').length],
    ['Submissions: on time', status('On time')], ['Submissions: late', status('Late')], ['Submissions: not submitted', status('Not submitted')],
    ...sheets.map(t => [`Rows in ${t.name}`, t.rows.length] as Cell[]),
  ];
  return [{ name: 'Summary', head: ['Item', 'Value'], rows: summary }, ...sheets];
}
