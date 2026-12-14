// KCL's setup workbook -> rows for People, Checklists, Shifts and Managers, plus every problem and change, listed by
// sheet, row and ID only (never a name or a phone number). Pure: no I/O. scripts/import-workbook.ts does the reading
// and, only after approval, the writing.
import { DAYS, normalizePhone, parseDays } from './people.ts';
import type { Row } from './schema.ts';
import { normTime } from './time.ts';

export type Note = { sheet: string; row: number; id: string; text: string };
export type ImportPlan = {
  /** Checklists: the workbook's one-list-per-designation rows; fromDesignations() in checklists.ts turns them into roles. */
  People: Row[]; Checklists: Row[]; Shifts: Row[]; Managers: Row[];
  problems: Note[]; changes: Note[]; skipped: string[];
};
type Sheets = Record<string, unknown[][]>;
type Col = [field: string, header: RegExp];

const txt = (v: unknown) => (v == null ? '' : String(v).trim());
const k = (v: unknown) => txt(v).toLowerCase().replace(/\s+/g, ' ');
/** 70184 / 70184.0 / "70184" -> "70184". */
const idText = (v: unknown) => (typeof v === 'number' ? String(Math.round(v)) : txt(v).replace(/\.0+$/, ''));

/** First row where at least half the headers match; returns its index and a field -> column map. */
function findTable(rows: unknown[][], cols: Col[]): { at: number; col: Record<string, number> } | null {
  for (let i = 0; i < rows.length; i++) {
    const cells = (rows[i] ?? []).map(txt);
    const col: Record<string, number> = {};
    for (const [f, re] of cols) { const j = cells.findIndex(c => re.test(c)); if (j >= 0) col[f] = j; }
    if (Object.keys(col).length * 2 >= cols.length) return { at: i, col };
  }
  return null;
}
/** Data rows under the header as { row: Excel row number, v: field -> raw cell }, blank rows skipped. */
function table(sheets: Sheets, name: string, cols: Col[], problems: Note[]) {
  const rows = sheets[name];
  const t = rows && findTable(rows, cols);
  if (!t) { problems.push({ sheet: name, row: 0, id: '', text: rows ? 'header row not found: sheet not imported' : 'sheet missing' }); return []; }
  return rows.slice(t.at + 1).map((r, i) => ({ row: t.at + i + 2, v: Object.fromEntries(cols.map(([f]) => [f, (r ?? [])[t.col[f]]])) }))
    .filter(x => Object.values(x.v).some(c => txt(c) !== ''));
}
const pick = (v: unknown, allowed: string[]) => allowed.find(a => k(a) === k(v)) ?? null;
const yn = (v: unknown) => pick(txt(v).slice(0, 1), ['Y', 'N']);

/** ['Mon'..'Sat'] -> "Mon-Sat"; a non-contiguous set -> "Mon,Wed,Fri". */
export function compactDays(days: string[]): string {
  const idx = days.map(d => DAYS.indexOf(d));
  const run = idx.every((x, i) => i === 0 || x === idx[i - 1] + 1);
  return days.length === 7 ? 'All' : run && days.length > 1 ? `${days[0]}-${days.at(-1)}` : days.join(',');
}

const EMPLOYEE_COLS: Col[] = [['employee_id', /^employee id$/i], ['name', /^employee name$/i], ['phone', /^whatsapp/i],
  ['designation', /^designation$/i], ['department', /^department$/i], ['shift_type', /^shift type$/i],
  ['current_shift', /^current shift/i], ['weekly_off', /^weekly off/i], ['night_eligible', /night/i],
  ['reporting_manager', /^reporting manager/i], ['active', /^active/i]];
const CHECKLIST_COLS: Col[] = [['designation', /^designation$/i], ['task_no', /^task (sl|no)/i], ['task', /^(responsibility|task$)/i],
  ['frequency', /^frequency/i], ['shifts', /^applies to shifts/i], ['mandatory', /^mandatory/i]];
const SHIFT_COLS: Col[] = [['shift', /^shift$/i], ['start', /^shift start/i], ['end', /^shift end/i], ['deadline', /deadline/i],
  ['working_days', /^days worked/i]];
// Confirmed by the owner. Other unmatched titles stay as written until KCL decides.
const MANAGER_ALIASES: Record<string, string> = { 'operation head': 'Operations Head' };
const MANAGER_COLS: Col[] = [['title', /^role$/i], ['phone', /^whatsapp/i], ['summary_shifts', /^receive summary/i]];
const FREQUENCIES = ['Daily', 'Per shift', 'Weekly', 'Monthly'];
const SKIP: Record<string, string> = {
  'Instructions': 'instructions only',
  'Shift Requirements': 'staffing numbers, for the weekly shift board (out of scope)',
  'Allocation Rules': 'rules for the weekly shift board (out of scope)',
  'Approved Leave': 'lists people by name, not employee ID; not imported',
};

export function planImport(sheets: Sheets): ImportPlan {
  const problems: Note[] = [], changes: Note[] = [];
  const note = (list: Note[], sheet: string, row: number, id: string, text: string) => list.push({ sheet, row, id, text });

  // Shifts first: People's current shift is checked against them.
  const Shifts: Row[] = [];
  for (const { row, v } of table(sheets, 'Shifts', SHIFT_COLS, problems)) {
    const shift = txt(v.shift);
    if (!shift) { note(problems, 'Shifts', row, '', 'no shift name: not imported'); continue; }
    const start = normTime(v.start), end = normTime(v.end), deadline = txt(v.deadline) ? normTime(v.deadline) : '';
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) { note(problems, 'Shifts', row, shift, 'start or end time not readable: not imported'); continue; }
    if (deadline && !/^\d{2}:\d{2}$/.test(deadline)) note(problems, 'Shifts', row, shift, 'deadline not readable: left blank (= shift end)');
    const days = compactDays(parseDays(txt(v.working_days)));
    if (txt(v.working_days) && days !== txt(v.working_days)) note(changes, 'Shifts', row, shift, `working days "${txt(v.working_days)}" written as "${days}"`);
    Shifts.push({ shift, start, end, deadline: /^\d{2}:\d{2}$/.test(deadline) ? deadline : '', working_days: days, active: 'Y' });
  }
  const shiftNames = Shifts.map(s => s.shift);

  const Managers: Row[] = [];
  for (const { row, v } of table(sheets, 'Managers', MANAGER_COLS, problems)) {
    const title = txt(v.title);
    if (!title) { note(problems, 'Managers', row, '', 'no role: not imported'); continue; }
    if (Managers.some(m => k(m.title) === k(title))) { note(problems, 'Managers', row, title, 'duplicate role: not imported'); continue; }
    const p = normalizePhone(v.phone);
    if (!txt(v.phone)) note(problems, 'Managers', row, title, 'no WhatsApp number: imported without one, so no summaries');
    else if (!p.phone) note(problems, 'Managers', row, title, 'WhatsApp number is not a valid mobile number: imported without one');
    else if (p.added91) note(changes, 'Managers', row, title, 'WhatsApp number: added 91');
    Managers.push({ title, login_email: '', phone: p.phone, gets_summary: 'Y', summary_shifts: txt(v.summary_shifts) || 'All', active: 'Y' });
  }
  if (sheets.Managers) note(changes, 'Managers', 0, '', 'the Name column is not stored: the Managers tab keeps role, phone and shifts only');

  const Checklists: Row[] = [];
  for (const { row, v } of table(sheets, 'Checklists', CHECKLIST_COLS, problems)) {
    const designation = txt(v.designation), task = txt(v.task), no = idText(v.task_no);
    const id = `${designation || '?'} #${no || '?'}`;
    if (!task) continue; // a numbered row with no task yet
    if (!designation) { note(problems, 'Checklists', row, id, 'no designation: not imported'); continue; }
    if (!/^\d+$/.test(no)) { note(problems, 'Checklists', row, id, 'task number missing or not a whole number: not imported'); continue; }
    if (Checklists.some(t => k(t.designation) === k(designation) && t.task_no === no)) { note(problems, 'Checklists', row, id, 'duplicate task number: not imported'); continue; }
    const frequency = pick(v.frequency, FREQUENCIES);
    if (txt(v.frequency) && !frequency) note(problems, 'Checklists', row, id, `frequency "${txt(v.frequency)}" is not one of ${FREQUENCIES.join(', ')}: left blank`);
    const mandatory = yn(v.mandatory);
    if (txt(v.mandatory) && !mandatory) note(problems, 'Checklists', row, id, 'mandatory is not Y or N: left blank');
    Checklists.push({ designation, task_no: no, task, frequency: frequency ?? '', shifts: txt(v.shifts) || 'All', mandatory: mandatory ?? '', active: 'Y' });
  }

  const People: Row[] = [];
  const firstRow = new Map<string, number>();
  const badManager = new Map<string, string[]>(), noList = new Map<string, string[]>();
  for (const { row, v } of table(sheets, 'Employees', EMPLOYEE_COLS, problems)) {
    const id = idText(v.employee_id);
    if (!id) { note(problems, 'Employees', row, '', 'no employee ID: not imported'); continue; }
    if (!/^[A-Za-z0-9_-]+$/.test(id)) { note(problems, 'Employees', row, id, 'employee ID has characters other than letters, digits, - and _: not imported'); continue; }
    if (firstRow.has(id)) { note(problems, 'Employees', row, id, `duplicate employee ID (first on row ${firstRow.get(id)}): not imported`); continue; }
    if (!txt(v.name)) { note(problems, 'Employees', row, id, 'no name: not imported'); continue; }
    firstRow.set(id, row);

    const p = normalizePhone(v.phone);
    const digits = txt(v.phone).replace(/\.0+$/, '').replace(/\D/g, '').length;
    if (!txt(v.phone)) note(problems, 'Employees', row, id, 'no WhatsApp number: imported without one, so no reminders reach them');
    else if (!p.phone) note(problems, 'Employees', row, id, `WhatsApp number is not a valid mobile number (${digits} digits): imported without one`);
    else if (p.added91) note(changes, 'Employees', row, id, 'WhatsApp number: added 91');

    const shiftType = pick(v.shift_type, ['General', 'Rotating']);
    if (!shiftType) note(problems, 'Employees', row, id, `shift type "${txt(v.shift_type)}" is not General or Rotating: imported as General`);
    let current = txt(v.current_shift);
    if (k(current) === 'g') { current = 'General'; note(changes, 'Employees', row, id, 'current shift "G" written as "General"'); }
    const currentOk = !current || pick(current, shiftNames);
    if (!currentOk) note(problems, 'Employees', row, id, `current shift "${current}" is not in Shifts: left blank`);
    current = currentOk ? (current && (pick(current, shiftNames) as string)) : '';
    const off = txt(v.weekly_off) ? pick(txt(v.weekly_off).slice(0, 3), DAYS) : '';
    if (off === null) note(problems, 'Employees', row, id, `weekly off "${txt(v.weekly_off)}" is not a day: left blank`);
    const night = txt(v.night_eligible) ? yn(v.night_eligible) : '';
    if (night === null) note(problems, 'Employees', row, id, 'night shift answer is not Y or N: left blank');
    if (shiftType === 'Rotating') {
      const missing = [!current && 'current shift', !off && 'weekly off', !night && 'night shift Y/N'].filter(Boolean);
      if (missing.length) note(problems, 'Employees', row, id, `Rotating, but no ${missing.join(', ')}${!current ? ': no reminders until a shift is set' : ''}`);
    }
    const active = yn(v.active);
    if (!active) note(problems, 'Employees', row, id, 'Active is not Y or N: imported as Y');

    const designation = txt(v.designation), written = txt(v.reporting_manager);
    const manager = MANAGER_ALIASES[k(written)] ?? written;
    if (manager !== written) note(changes, 'Employees', row, id, `reporting manager "${written}" -> "${manager}"`);
    if (manager && !Managers.some(m => k(m.title) === k(manager))) badManager.set(manager, [...(badManager.get(manager) ?? []), id]);
    if (!Checklists.some(t => k(t.designation) === k(designation))) noList.set(designation || '(blank)', [...(noList.get(designation || '(blank)') ?? []), id]);
    People.push({ employee_id: id, name: txt(v.name), phone: p.phone, designation, department: txt(v.department),
      shift_type: shiftType ?? 'General', current_shift: current, weekly_off: off ?? '', night_eligible: night ?? '',
      reporting_manager: manager, active: active ?? 'Y', tab: '', updated_at: '' });
  }
  for (const [m, ids] of badManager) note(problems, 'Employees', 0, ids.join(' '),
    `reporting manager "${m}" is not a role in Managers (${ids.length}): imported as written; manager logins and summaries match on it`);
  for (const [d, ids] of noList) note(problems, 'Employees', 0, ids.join(' '),
    `designation "${d}" has no checklist (${ids.length}): imported, but no reminders until it has one`);

  const skipped = Object.keys(sheets).filter(s => !['Shifts', 'Managers', 'Checklists', 'Employees', 'Settings'].includes(s))
    .map(s => `${s}: ${SKIP[s] ?? 'not used by the bot'}`);
  if (sheets.Settings) skipped.push(`Settings: ${settingsNote(sheets.Settings)}`);
  return { People, Checklists, Shifts, Managers, problems, changes, skipped };
}

/** The Settings sheet's reminder answers, compared with the Reminders tab defaults Structure.gs writes. */
function settingsNote(rows: unknown[][]): string {
  const answer = (re: RegExp) => txt(rows.find(r => re.test(txt(r?.[0])))?.[1]);
  const before = answer(/first reminder/i), after = answer(/follow-up.*after/i), mgr = answer(/manager also get the follow-up/i);
  const same = Number(before) === 30 && Number(after) === 10 && /^y/i.test(mgr);
  return same
    ? 'reminder 30 min before, follow-up 10 min after to employee and manager: same as the Reminders tab defaults, nothing to import'
    : `reminder ${before || '?'} min before, follow-up ${after || '?'} min after, manager copy "${mgr || '?'}": differs from the Reminders tab defaults; set it there`;
}

/** Key a row is matched on when comparing with what the sheet already has. */
export const IMPORT_KEYS: Record<'People' | 'Shifts' | 'Managers', (r: Row) => string> = {
  People: r => k(r.employee_id),
  Shifts: r => k(r.shift),
  Managers: r => k(r.title),
};

/** Splits planned rows into new (to append), same (already there) and different (already there, never overwritten). */
export function diffWithSheet(tab: keyof typeof IMPORT_KEYS, planned: Row[], existing: Row[]) {
  const have = new Map(existing.map(r => [IMPORT_KEYS[tab](r), r]));
  const out = { add: [] as Row[], same: [] as string[], different: [] as { id: string; fields: string[] }[] };
  for (const r of planned) {
    const old = have.get(IMPORT_KEYS[tab](r));
    if (!old) { out.add.push(r); continue; }
    const fields = Object.keys(r).filter(f => !['tab', 'updated_at', 'role_id'].includes(f) && k(old[f]) !== k(r[f])); // case and spacing ignored
    if (fields.length) out.different.push({ id: IMPORT_KEYS[tab](r), fields });
    else out.same.push(IMPORT_KEYS[tab](r));
  }
  return out;
}
