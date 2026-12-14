// People + Shifts + Roles/Checklists/Tasks/Assignments + Forms + Holidays -> one row per person, with shift, deadline and task count resolved.
// Same rules as readEmployees() in apps-script/kcl_bot.gs; keep the two in step. Pure functions, no I/O.
import { personList, roleFor, roleLists } from './checklists.ts';
import type { Row, Snapshot } from './schema.ts';

const k = (v: unknown) => String(v ?? '').trim().toLowerCase();
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayIndex = (w: string) => DAYS.findIndex(d => d.toLowerCase() === w.trim().slice(0, 3).toLowerCase());

/**
 * "Mon-Sat", "Monday - Saturday", "Mon, Wed, Fri", "All" or blank -> day abbreviations in week order.
 * If nothing can be read, every day: a typo should never silently stop all reminders.
 */
export function parseDays(text: string): string[] {
  const t = String(text ?? '').trim();
  const out = new Set<string>();
  for (const part of t.split(/[,;]+/)) {
    const [a, b] = part.split(/\s*(?:-|–|—|\bto\b)\s*/i);
    const i = dayIndex(a ?? ''), j = b === undefined ? i : dayIndex(b);
    if (i < 0 || j < 0) continue;
    for (let d = i; ; d = (d + 1) % 7) { out.add(DAYS[d]); if (d === j) break; }
  }
  return out.size ? DAYS.filter(d => out.has(d)) : [...DAYS];
}

/** Works on this shift date? Rows without `works` (built before this view existed) always work. */
export function worksOn(e: Row, date: string): boolean {
  if (e.holidays && e.holidays.split(',').includes(date)) return false;
  if (e.works === undefined) return true;
  return e.works.split(',').includes(DAYS[new Date(date + 'T12:00:00Z').getUTCDay()]);
}

/** WhatsApp number: digits only; a 10-digit Indian mobile (6-9...) gets 91 in front. Returns '' when not usable. */
export function normalizePhone(v: unknown): { phone: string; added91: boolean } {
  const digits = String(v ?? '').replace(/\.0+$/, '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return { phone: '91' + digits, added91: true };
  if (/^91[6-9]\d{9}$/.test(digits)) return { phone: digits, added91: false };
  return { phone: '', added91: false };
}

/**
 * One row per person. Adds: role_id and designation (resolved from Roles; see lib/checklists.ts roleFor), shift
 * (current_shift for Rotating, else General), start, deadline (Shifts deadline, or end), tasks_total (active tasks
 * across the role's checklists), form_link, manager_id (= reporting_manager), active ('yes'/'no'; blank counts as
 * active, like Structure.gs), works and holidays (for worksOn), and tracked: 'yes' only with tasks and a shift time,
 * which is exactly who the bot reminds and scores. untracked says why not: 'no role', 'no checklist' or 'no shift'.
 */
export function employeesView(s: Pick<Snapshot, 'People' | 'Shifts' | 'Roles' | 'Checklists' | 'Tasks' | 'Assignments' | 'Forms' | 'Holidays'>): Row[] {
  const shifts = new Map(s.Shifts.filter(x => k(x.active) !== 'n').map(x => [k(x.shift), x]));
  const lists = roleLists(s);
  // role_id|shift: a role's form for one shift, or its only form ('' shift; also rows from before shift forms).
  const forms = new Map(s.Forms.filter(f => f.role_id).map(f => [`${f.role_id}|${k(f.shift)}`, f]));
  // ponytail: the holiday list is copied onto every row so worksOn() needs only the row. Fine for dozens of holidays.
  const holidays = s.Holidays.filter(h => k(h.active) !== 'n').map(h => (h.date ?? '').slice(0, 10)).filter(Boolean).join(',');
  return s.People.filter(p => (p.employee_id ?? '').trim()).map(p => {
    const shift = k(p.shift_type) === 'rotating' ? (p.current_shift ?? '').trim() : 'General';
    const sh = shifts.get(k(shift));
    const deadline = sh ? sh.deadline || sh.end || '' : '';
    const role = roleFor(p, s.Roles);
    const all = role && lists.get(role.role_id), mine = all ? personList(all, shift) : null; // only their shift's tasks
    const n = mine?.tasks.length ?? 0;
    const off = k(p.weekly_off).slice(0, 3);
    const untracked = !role || !lists.has(role.role_id) ? 'no role' : !n ? 'no checklist' : !deadline ? 'no shift' : '';
    return {
      ...p,
      role_id: role?.role_id ?? '', designation: role?.name ?? p.designation ?? '',
      shift, start: sh?.start ?? '', deadline, tasks_total: String(n),
      form_link: ((mine && forms.get(`${role!.role_id}|${k(mine.shift)}`)?.prefill_url) || '').replace('{employee_id}', encodeURIComponent(p.employee_id.trim())),
      manager_id: p.reporting_manager ?? '',
      active: k(p.active) === 'n' ? 'no' : 'yes',
      works: parseDays(sh?.working_days ?? '').filter(d => d.toLowerCase() !== off).join(','),
      holidays,
      tracked: untracked ? 'no' : 'yes', untracked,
    };
  });
}
