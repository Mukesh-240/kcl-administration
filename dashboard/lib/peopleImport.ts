// "Add employees" from Excel: the template, and the check of every uploaded row against the current sheet.
// Pure (no I/O). Rules: a blank cell never changes anything; nobody is ever removed; a row with any error is skipped
// whole and shown with its reasons; IDs repeated in the file, bad phones, and unknown roles, shifts or managers are errors.
import { validatePerson } from './admin.ts';
import { isOn } from './checklists.ts';
import type { LogEntry } from './checklistAdmin.ts';
import { key } from './metrics.ts';
import { DAYS, normalizePhone } from './people.ts';
import type { Snapshot } from './schema.ts';
import type { SheetSpec } from './xlsx.ts';

export const TEMPLATE_COLS = ['employee_id', 'name', 'phone', 'role', 'designation', 'department', 'shift_type', 'current_shift',
  'weekly_off', 'night_eligible', 'reporting_manager', 'active'] as const;
export type TemplateCol = (typeof TEMPLATE_COLS)[number];
export const TEMPLATE_SHEET = 'Employees';
export const MAX_ROWS = 1000;
const TEXT_MAX = 100;
const BLANK_ROWS = 500;

export type Upload = Record<TemplateCol, string> & { line: number };
export type Change = { field: string; old: string; new: string };
export type Checked = { line: number; employee_id: string; name: string; status: 'new' | 'changed' | 'same' | 'error'; errors: string[]; changes: Change[] };
export type Plan = {
  rows: Checked[];
  counts: Record<Checked['status'], number>;
  adds: Record<string, string>[];
  edits: { id: string; patch: Record<string, string> }[];
  log: LogEntry[];
};

const activeShifts = (s: Pick<Snapshot, 'Shifts'>) => s.Shifts.filter(x => x.shift && isOn(x)).map(x => x.shift);
const activeManagers = (s: Pick<Snapshot, 'Managers'>) => s.Managers.filter(m => m.title && isOn(m)).map(m => m.title);
const activeRoles = (s: Pick<Snapshot, 'Roles'>) => s.Roles.filter(r => r.role_id && r.name && isOn(r));

/** The template: an Employees tab with dropdowns, and an Instructions tab with an example row and the allowed values. */
export function templateSheets(s: Pick<Snapshot, 'Shifts' | 'Managers' | 'Roles'>): SheetSpec[] {
  const values: [string, string[]][] = [
    ['Roles', activeRoles(s).map(r => r.name)], ['Shift types', ['General', 'Rotating']], ['Shifts', activeShifts(s)],
    ['Weekly off', DAYS], ['Y / N', ['Y', 'N']], ['Managers', activeManagers(s)],
  ];
  const help: [TemplateCol, string, string][] = [
    ['employee_id', 'Required. Letters, digits, - and _ only. An existing ID updates that person; a new ID adds one.', '70301'],
    ['name', 'Required for a new person.', 'R. Priya'],
    ['phone', 'WhatsApp number: 10 digits starting 6, 7, 8 or 9 (91 in front is fine).', '9876543210'],
    ['role', 'Pick from the list. Sets the checklists.', values[0][1][0] ?? ''],
    ['designation', 'Optional. Used only when role is blank, and must then be a role name. With a role, it is set to the role.', ''],
    ['department', 'Free text.', 'Stores'],
    ['shift_type', 'General or Rotating.', 'General'],
    ['current_shift', 'Pick from the list (used for Rotating).', values[2][1][0] ?? ''],
    ['weekly_off', 'Sun, Mon, Tue, Wed, Thu, Fri or Sat.', 'Sun'],
    ['night_eligible', 'Y or N.', 'N'],
    ['reporting_manager', 'Pick from the list.', values[5][1][0] ?? ''],
    ['active', 'Y or N. N switches a person off; nobody is ever deleted.', 'Y'],
  ];
  const LIST_COL = TEMPLATE_COLS.length + 1; // allowed values sit right of the example row (column N), never under it
  const pad = (cells: string[]) => [...cells, ...Array(LIST_COL - cells.length).fill('')];
  const height = Math.max(help.length, ...values.map(v => v[1].length));
  const rows = Array.from({ length: height }, (_, i) => [...pad(help[i] ?? []), ...values.map(v => v[1][i] ?? '')]);
  const lists: Record<number, string> = {};
  const listOf: [TemplateCol, number][] = [['role', 0], ['shift_type', 1], ['current_shift', 2], ['weekly_off', 3], ['night_eligible', 4], ['active', 4], ['reporting_manager', 5]];
  for (const [field, v] of listOf) {
    const n = values[v][1].length, letter = String.fromCharCode(65 + LIST_COL + v);
    if (n) lists[TEMPLATE_COLS.indexOf(field)] = `'Instructions'!$${letter}$2:$${letter}$${n + 1}`;
  }
  const blank = pad([]);
  return [
    { name: TEMPLATE_SHEET, head: [...TEMPLATE_COLS], rows: [], blankRows: BLANK_ROWS, lists },
    { name: 'Instructions', head: [...pad(['column', 'what to enter', 'example']), ...values.map(v => v[0])], rows: [
      ...rows, blank,
      pad(['Rules', 'A blank cell never erases what is already saved. Nobody is ever deleted. Nothing is saved until you press Confirm.']),
      blank, pad(['Example row (copy it to the Employees tab):']), pad([...TEMPLATE_COLS]), pad(help.map(h => h[2])),
    ] },
  ];
}

/** Sheet cells -> one object per non-blank row, by header name. Header spelling is forgiving ("Employee ID" works). */
export function rowsFromSheet(cells: string[][]): Upload[] {
  const norm = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const head = (cells[0] ?? []).map(norm);
  if (!head.includes('employee_id')) throw new Error(`The first row must be the template's headers (${TEMPLATE_COLS.join(', ')}).`);
  return cells.slice(1).map((r, i) => {
    const o = { line: i + 2 } as Upload;
    TEMPLATE_COLS.forEach(c => { const j = head.indexOf(c); o[c] = j < 0 ? '' : String(r[j] ?? '').trim(); });
    return o;
  }).filter(o => TEMPLATE_COLS.some(c => o[c]));
}

const yn = (v: string) => (['y', 'yes', 'true', '1', 'active'].includes(key(v)) ? 'Y' : ['n', 'no', 'false', '0', 'inactive'].includes(key(v)) ? 'N' : '');
const same = (f: string, a: string, b: string) => f === 'active' ? (['n', 'no'].includes(key(a)) ? 'N' : 'Y') === b
  : f === 'phone' ? (normalizePhone(a).phone || a) === b : key(a) === key(b);

/** One row's fields as People values, or the reasons it cannot be saved. Blank cells are left out. */
function checkRow(u: Upload, s: Snapshot): { fields: Record<string, string>; errors: string[] } {
  const errors: string[] = [], fields: Record<string, string> = {};
  TEMPLATE_COLS.forEach(c => { if (u[c].length > TEXT_MAX) errors.push(`${c} is too long (max ${TEXT_MAX})`); });
  if (!u.employee_id) errors.push('employee_id is blank');
  else if (!/^[A-Za-z0-9_-]+$/.test(u.employee_id)) errors.push('employee_id may only have letters, digits, - and _');
  if (u.name) fields.name = u.name.replace(/\s+/g, ' ');
  if (u.phone) {
    const { phone } = normalizePhone(u.phone);
    if (phone) fields.phone = phone; else errors.push(`phone "${u.phone}" is not a 10-digit mobile number starting 6-9`);
  }
  const roleName = u.role || u.designation;
  if (roleName) {
    const r = activeRoles(s).find(x => key(x.name) === key(roleName) || key(x.role_id) === key(roleName));
    if (r) { fields.role_id = r.role_id; fields.designation = r.name; }
    else errors.push(`${u.role ? 'role' : 'designation'} "${roleName}" is not a role`);
  }
  if (u.department) fields.department = u.department;
  const pick = (c: TemplateCol, allowed: string[], what: string) => {
    if (!u[c]) return;
    const m = allowed.find(a => key(a) === key(u[c]) || (c === 'weekly_off' && key(a) === key(u[c]).slice(0, 3)));
    if (m) fields[c] = m; else errors.push(`${c} "${u[c]}" is not ${what}`);
  };
  pick('shift_type', ['General', 'Rotating'], 'General or Rotating');
  pick('current_shift', activeShifts(s), 'a shift in Shifts');
  pick('weekly_off', DAYS, 'a day (Sun to Sat)');
  pick('reporting_manager', activeManagers(s), 'a manager in Managers');
  for (const c of ['night_eligible', 'active'] as const) {
    if (u[c]) { if (yn(u[c])) fields[c] = yn(u[c]); else errors.push(`${c} "${u[c]}" must be Y or N`); }
  }
  return { fields, errors };
}

/** Checks every row. Nothing is written here: the caller writes adds and edits, and log goes to the Audit log. */
export function planImport(input: unknown, s: Snapshot): Plan {
  if (!Array.isArray(input) || !input.length) throw new Error('The file has no employee rows under the header.');
  if (input.length > MAX_ROWS) throw new Error(`At most ${MAX_ROWS} rows per upload.`);
  const uploads = input.map((x, i) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const u = { line: Number(o.line) || i + 2 } as Upload;
    TEMPLATE_COLS.forEach(c => { u[c] = typeof o[c] === 'string' || typeof o[c] === 'number' ? String(o[c]).trim() : ''; });
    return u;
  });
  const lines = new Map<string, number[]>();
  uploads.forEach(u => { if (u.employee_id) lines.set(key(u.employee_id), [...(lines.get(key(u.employee_id)) ?? []), u.line]); });
  const plan: Plan = { rows: [], counts: { new: 0, changed: 0, same: 0, error: 0 }, adds: [], edits: [], log: [] };
  const reason = 'Excel upload';

  for (const u of uploads) {
    const { fields, errors } = checkRow(u, s);
    const dup = lines.get(key(u.employee_id));
    if (dup && dup.length > 1) errors.push(`employee_id ${u.employee_id} is on more than one row (rows ${dup.join(', ')})`);
    const old = s.People.find(p => key(p.employee_id) === key(u.employee_id));
    if (!old && !u.name && u.employee_id) errors.push('name is required for a new person');
    let status: Checked['status'] = 'error', changes: Change[] = [];
    if (!errors.length && !old) {
      try {
        const p = validatePerson({ employee_id: u.employee_id, active: 'Y', shift_type: 'General', ...fields }, s);
        plan.adds.push(p);
        plan.log.push({ action: 'employee.add', target: p.employee_id, new_value: JSON.stringify(p), reason });
        status = 'new';
      } catch (e) { errors.push(e instanceof Error ? e.message : 'Not valid'); }
    } else if (!errors.length && old) {
      changes = Object.entries(fields).filter(([f, v]) => !same(f, old[f] ?? '', v)).map(([f, v]) => ({ field: f, old: old[f] ?? '', new: v }));
      status = changes.length ? 'changed' : 'same';
      if (changes.length) {
        plan.edits.push({ id: old.employee_id, patch: Object.fromEntries(changes.map(c => [c.field, c.new])) });
        changes.forEach(c => plan.log.push({ action: 'employee.edit', target: old.employee_id, field: c.field, old_value: c.old, new_value: c.new, reason }));
      }
    }
    plan.counts[status]++;
    plan.rows.push({ line: u.line, employee_id: u.employee_id, name: u.name || old?.name || '', status, errors, changes });
  }
  return plan;
}

/** Everything Confirm would write, old values included: if it differs from the preview, nothing is saved. */
export const fingerprint = (p: Plan) => JSON.stringify(p.log);

/** For "Download error rows": the template's columns as uploaded, plus why each row was refused. Re-uploadable. */
export function errorSheet(uploads: Upload[], rows: Checked[]): SheetSpec {
  const bad = new Map(rows.filter(r => r.status === 'error').map(r => [r.line, r.errors.join('; ')]));
  return { name: TEMPLATE_SHEET, head: [...TEMPLATE_COLS, 'errors'],
    rows: uploads.filter(u => bad.has(u.line)).map(u => [...TEMPLATE_COLS.map(c => u[c]), bad.get(u.line) ?? '']) };
}
