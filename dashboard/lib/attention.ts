// Needs attention: everything that stops someone being reminded, scored or summarised, with where to fix it.
// Problems that hit many people at once (a designation that is not a role, an unknown manager title) are one line each.
import { isOn, roleLists } from './checklists.ts';
import { isActive, key } from './metrics.ts';
import { normalizePhone } from './people.ts';
import type { Row, Snapshot } from './schema.ts';

export type Fix = 'person' | 'roles' | 'checklists' | 'managers' | 'messages' | 'sheet';
export type Issue = { area: string; id: string; problem: string; fix: Fix };

const FAILED_DAYS = 7;

export function needsAttention(s: Pick<Snapshot, 'People' | 'Employees' | 'Managers' | 'Messages' | 'Roles' | 'Checklists' | 'Tasks' | 'Assignments'>, today: string): Issue[] {
  const out: Issue[] = [];
  const managerTitles = new Set(s.Managers.map(m => key(m.title)).filter(Boolean));
  const noList = new Map<string, string[]>(), badManager = new Map<string, string[]>();

  s.People.forEach(p => { if (!(p.employee_id ?? '').trim()) out.push({ area: 'People', id: `row ${p._row ?? '?'}`, problem: 'no employee ID', fix: 'sheet' }); });
  s.Employees.filter(e => e.employee_id && isActive(e.active)).forEach(e => {
    const id = e.employee_id, add = (problem: string) => out.push({ area: 'People', id, problem, fix: 'person' });
    if (!(e.phone ?? '').trim()) add('no WhatsApp number');
    else if (!normalizePhone(e.phone).phone) add('WhatsApp number is not a valid mobile number');
    if (!e.deadline) add( // checked on its own, so a person with no checklist AND no shift shows both
      key(e.shift_type) === 'rotating' && !e.current_shift ? 'Rotating, but no current shift' : `shift "${e.shift}" is not in Shifts`);
    if (key(e.shift_type) === 'rotating' && !e.weekly_off) add('Rotating, but no weekly off: reminded every working day');
    if (e.untracked === 'no role') noList.set(e.designation || '(blank)', [...(noList.get(e.designation || '(blank)') ?? []), id]);
    const m = (e.reporting_manager ?? '').trim();
    if (!m) add('no reporting manager: no manager follow-ups or summaries');
    else if (!managerTitles.has(key(m))) badManager.set(m, [...(badManager.get(m) ?? []), id]);
  });
  for (const [d, ids] of noList) out.push({ area: 'Roles', id: ids.join(' '), problem: `designation "${d}" is not an active role (${ids.length}): no reminders`, fix: 'roles' });
  const lists = roleLists(s);
  s.Roles.filter(r => r.role_id && isOn(r) && !lists.get(r.role_id)?.tasks.length).forEach(r => {
    const n = s.Employees.filter(e => e.role_id === r.role_id && isActive(e.active)).length;
    out.push({ area: 'Checklists', id: r.name || r.role_id, problem: `role has no checklist with tasks (${n} ${n === 1 ? 'person' : 'people'}): no reminders`, fix: 'checklists' });
  });
  for (const [m, ids] of badManager) out.push({ area: 'Managers', id: ids.join(' '), problem: `reporting manager "${m}" is not in Managers (${ids.length})`, fix: 'managers' });

  s.Managers.filter(m => m.title && key(m.active) !== 'n').forEach(m => {
    if (key(m.gets_summary) !== 'n' && !normalizePhone(m.phone).phone) {
      out.push({ area: 'Managers', id: m.title, problem: 'no valid WhatsApp number: no follow-ups or summaries reach them', fix: 'managers' });
    }
  });

  const since = new Date(Date.parse(today + 'T00:00:00Z') - FAILED_DAYS * 86400000).toISOString().slice(0, 10);
  s.Messages.filter((r: Row) => (r.delivery_status ?? '').startsWith('failed') && (r.timestamp ?? '') >= since).forEach(r => {
    out.push({ area: 'Messages', id: r.employee_id, problem: `${r.timestamp.slice(0, 16)} ${r.type}: ${r.delivery_status}`, fix: 'messages' });
  });
  return out;
}
