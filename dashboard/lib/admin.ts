// Owner actions: validate input, write the sheet, return the Audit log rows. Role is checked by the caller.
import { ROLES, type Row, type Snapshot, type User } from './schema.ts';
import { roleFor } from './checklists.ts';
import { BadRequest, applyChecklistAction, isChecklistAction, type LogEntry, type ModelTab, type ModelWriter } from './checklistAdmin.ts';
import { key } from './metrics.ts';
import { applyReminderAction, isReminderAction } from './reminderAdmin.ts';
import { applySetupAction, isSetupAction } from './setupAdmin.ts';
import { DAYS, normalizePhone } from './people.ts';

export { BadRequest };
const fail = (m: string): never => { throw new BadRequest(m); };

type WriteTab = 'People' | 'Users' | ModelTab;
export type Writer = ModelWriter & {
  appendRow(tab: WriteTab, obj: Record<string, string>): Promise<void>;
  updateWhere(tab: WriteTab, where: (r: Row) => boolean, patch: Record<string, string>): Promise<void>;
  /** Creates or updates the Supabase login. Never logged. */
  setPassword(email: string, password: string): Promise<unknown>;
};
export const MIN_PASSWORD = 10;
export type { LogEntry }; // one Audit log row (timestamp and email are added by the caller)

const str = (v: unknown, name: string, max: number, re?: RegExp): string => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : fail(`${name} must be text`);
  if (s.length > max) fail(`${name} is too long (max ${max})`);
  if (s && re && !re.test(s)) fail(`${name} is not valid`);
  return s;
};
/** Blank, or one of `allowed` (case-insensitive), returned in the allowed spelling. */
const oneOf = (v: unknown, name: string, allowed: string[]): string => {
  const s = str(v, name, 40);
  const m = allowed.find(a => key(a) === key(s));
  return !s ? '' : m ?? fail(`${name} must be one of: ${allowed.join(', ')}`);
};

export const PERSON_FIELDS = ['name', 'phone', 'designation', 'department', 'shift_type', 'current_shift',
  'weekly_off', 'night_eligible', 'reporting_manager', 'active', 'role_id'] as const;
// Titles such as "SCM Head" are manager IDs, so spaces and a few marks are allowed.
const MANAGER_ID = /^[A-Za-z0-9 _.&()-]+$/;

/**
 * A People row from form input. Phone: 10-digit mobiles get 91; anything else unusable is refused.
 * Role: role_id must be in Roles, and designation is set to the role's name so the sheet stays readable.
 */
export function validatePerson(input: Record<string, unknown>, snap: Pick<Snapshot, 'Shifts' | 'Roles'>): Record<string, string> {
  const rawPhone = str(input.phone, 'Phone', 20);
  const { phone } = normalizePhone(rawPhone);
  if (rawPhone && !phone) fail('Phone must be a 10-digit mobile number, or 91 and the number');
  const shifts = snap.Shifts.map(s => s.shift).filter(Boolean);
  const p = {
    employee_id: str(input.employee_id, 'Employee ID', 40, /^[A-Za-z0-9_-]+$/),
    name: str(input.name, 'Name', 100),
    phone,
    designation: str(input.designation, 'Designation', 100),
    department: str(input.department, 'Department', 100),
    shift_type: oneOf(input.shift_type, 'Shift type', ['General', 'Rotating']), // blank = General, as in Structure.gs
    current_shift: oneOf(input.current_shift, 'Current shift', shifts.length ? shifts : ['General', 'A', 'B', 'C']),
    weekly_off: oneOf(input.weekly_off, 'Weekly off', DAYS),
    night_eligible: oneOf(input.night_eligible, 'Night shift', ['Y', 'N']),
    reporting_manager: str(input.reporting_manager, 'Reporting manager', 100),
    active: input.active === false || ['no', 'n'].includes(key(input.active)) ? 'N' : 'Y',
    role_id: str(input.role_id, 'Role', 10),
  };
  if (p.role_id) {
    const role = snap.Roles.find(r => r.role_id === p.role_id) ?? fail(`Role ${p.role_id} not found`);
    p.designation = role.name;
  } else p.role_id = roleFor(p, snap.Roles)?.role_id ?? ''; // typed a designation that is a role name
  if (!p.employee_id) fail('Employee ID is required');
  if (!p.name) fail('Name is required');
  return p;
}

/** Applies one owner action. Throws BadRequest for invalid input. */
export async function applyAction(body: unknown, snap: Snapshot, user: User, w: Writer): Promise<LogEntry[]> {
  if (!body || typeof body !== 'object') fail('Invalid request');
  const b = body as Record<string, unknown>;

  switch (b.action) {
    case 'employee.save': {
      const p = validatePerson((b.employee ?? {}) as Record<string, unknown>, snap);
      const old = snap.People.find(r => key(r.employee_id) === key(p.employee_id));
      if (b.isNew) {
        if (old) fail(`Employee ${p.employee_id} already exists`);
        await w.appendRow('People', p);
        return [{ action: 'employee.add', target: p.employee_id, new_value: JSON.stringify(p) }];
      }
      if (!old) fail(`Employee ${p.employee_id} not found`);
      const changed = PERSON_FIELDS.filter(f => (old![f] ?? '') !== p[f]);
      if (!changed.length) fail('Nothing changed');
      await w.updateWhere('People', r => key(r.employee_id) === key(p.employee_id), Object.fromEntries(changed.map(f => [f, p[f]])));
      return changed.map(f => ({ action: 'employee.edit', target: p.employee_id, field: f, old_value: old![f] ?? '', new_value: p[f] }));
    }
    case 'employee.active': {
      const id = str(b.employee_id, 'Employee ID', 40);
      const old = snap.People.find(r => key(r.employee_id) === key(id));
      if (!old) fail(`Employee ${id} not found`);
      const active = b.active ? 'Y' : 'N';
      await w.updateWhere('People', r => key(r.employee_id) === key(id), { active });
      return [{ action: active === 'Y' ? 'employee.activate' : 'employee.deactivate', target: old!.employee_id,
        field: 'active', old_value: old!.active ?? '', new_value: active }];
    }
    case 'form.set': {
      const value = b.open ? 'yes' : 'no';
      const old = snap.Settings.find(r => key(r.key) === 'form_open');
      if (old) await w.updateWhere('Settings', r => key(r.key) === 'form_open', { value });
      else await w.appendRow('Settings', { key: 'form_open', value });
      return [{ action: 'form.' + (value === 'yes' ? 'open' : 'close'), target: 'form_open', field: 'value',
        old_value: old?.value ?? '', new_value: value }];
    }
    case 'user.save': {
      const email = str(b.email, 'Email', 200, /^[^\s@]+@[^\s@]+\.[^\s@]+$/).toLowerCase();
      const role = str(b.role, 'Role', 10);
      const manager_id = str(b.manager_id, 'Manager ID', 100, MANAGER_ID);
      if (!email) fail('Email is required');
      if (!(ROLES as readonly string[]).includes(role)) fail('Role must be owner, md or manager');
      if (role === 'manager' && !manager_id) fail('A manager needs a manager ID');
      const old = snap.Users.find(r => key(r.email) === email);
      const password = typeof b.password === 'string' ? b.password : '';
      if (old && email === user.email && role !== 'owner') fail('You cannot remove your own owner role');
      if (!old && !password) fail('A new user needs a password');
      if (password && (password.length < MIN_PASSWORD || password.length > 200)) fail(`Password must be at least ${MIN_PASSWORD} characters`);
      if (password) await w.setPassword(email, password); // first, so a Supabase failure leaves the sheet unchanged
      if (old) await w.updateWhere('Users', r => key(r.email) === email, { role, manager_id });
      else await w.appendRow('Users', { email, role, manager_id, failed_logins: '0', active: 'Y' });
      return [{ action: old ? 'user.edit' : 'user.add', target: email,
        old_value: old ? `role=${old.role ?? ''}${old.manager_id ? ` manager_id=${old.manager_id}` : ''}` : '',
        new_value: `role=${role}${manager_id ? ` manager_id=${manager_id}` : ''}${password ? ' (password set)' : ''}` }];
    }
    case 'user.unlock': {
      const email = str(b.email, 'Email', 200).toLowerCase();
      if (!snap.Users.some(r => key(r.email) === email)) fail(`User ${email} not found`);
      await w.updateWhere('Users', r => key(r.email) === email, { failed_logins: '0', locked_until: '' });
      return [{ action: 'user.unlock', target: email }];
    }
    case 'user.active': { // no deletes: a disabled login keeps its row and its history
      const email = str(b.email, 'Email', 200).toLowerCase();
      const active = b.active ? 'Y' : 'N';
      if (email === user.email && active === 'N') fail('You cannot disable yourself');
      const old = snap.Users.find(r => key(r.email) === email);
      if (!old) fail(`User ${email} not found`);
      await w.updateWhere('Users', r => key(r.email) === email, { active });
      return [{ action: active === 'Y' ? 'user.enable' : 'user.disable', target: email, field: 'active',
        old_value: old!.active || 'Y', new_value: active }];
    }
    default:
      if (isReminderAction(b.action)) return applyReminderAction(b, snap, w);
      if (isSetupAction(b.action)) return applySetupAction(b, snap, w, validatePerson);
      return isChecklistAction(b.action) ? applyChecklistAction(b, snap, w) : fail('Unknown action');
  }
}
