// Roles -> Assignments -> Checklists -> Tasks. Pure functions, no I/O.
// Same rules as roleLists_() / roleFor_() in apps-script/Structure.gs; keep the two in step.
import type { Row, Snapshot } from './schema.ts';

export const FREQUENCIES = ['Daily', 'Per shift', 'Weekly', 'Monthly'];
const k = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
/** Blank counts as on, like everywhere else in the sheet. */
export const isOn = (r: Row) => !['n', 'no'].includes(k(r.active));

export type Task = Row & { no: string };
export type Section = { checklist: Row; tasks: Task[] };
/** One role's form: one section per checklist, tasks numbered 1..n across the whole form. */
export type RoleList = { role: Row; sections: Section[]; tasks: Task[] };
export type Model = Pick<Snapshot, 'Roles' | 'Checklists' | 'Tasks' | 'Assignments'>;

/** Tasks of a checklist in `order` (ties: sheet order). Switched-off tasks only with includeOff. */
export function checklistTasks(tasks: Row[], checklistId: string, includeOff = false): Row[] {
  return tasks.map((t, i) => ({ t, i }))
    .filter(({ t }) => t.checklist_id === checklistId && (t.task ?? '').trim() && (includeOff || isOn(t)))
    .sort((a, b) => (Number(a.t.order) || 0) - (Number(b.t.order) || 0) || a.i - b.i)
    .map(({ t }) => t);
}

/**
 * Active role id -> its form. Sections follow the Checklists tab order; a checklist with no active tasks is left out
 * (a Google Form checkbox question needs at least one choice). A role whose checklists are all empty has no tasks.
 */
export function roleLists(s: Model): Map<string, RoleList> {
  const out = new Map<string, RoleList>();
  for (const role of s.Roles.filter(r => r.role_id && isOn(r))) {
    const ids = new Set(s.Assignments.filter(a => a.role_id === role.role_id && isOn(a)).map(a => a.checklist_id));
    let n = 0;
    const sections = s.Checklists.filter(c => ids.has(c.checklist_id) && isOn(c))
      .map(checklist => ({ checklist, tasks: checklistTasks(s.Tasks, checklist.checklist_id).map(t => ({ ...t, no: String(++n) })) }))
      .filter(x => x.tasks.length);
    out.set(role.role_id, { role, sections, tasks: sections.flatMap(x => x.tasks) });
  }
  return out;
}

/** "All", blank, or a list like "A, B" / "General; C". Same as coversShift_() in apps-script/kcl_bot.gs. */
export function coversShift(list: string | undefined, shift: string): boolean {
  const want = k(list);
  return !want || want === 'all' || want === 'all shifts' || want.split(/[,;/]+/).map(x => x.trim()).includes(k(shift));
}
/** Some task is for particular shifts only: the role then has one form per shift. */
export const splitsByShift = (l: RoleList) => l.tasks.some(t => !coversShift(t.shifts, '\u0000'));
/**
 * A role's form for one shift: only that shift's tasks (blank or "All" = general, on every form), renumbered 1..n.
 * shift '' = the whole list. Same rules as shiftList_() in apps-script/Structure.gs.
 */
export function shiftList(l: RoleList, shift: string): RoleList & { shift: string } {
  if (!shift) return { ...l, shift: '' };
  let n = 0;
  const sections = l.sections.map(s => ({ checklist: s.checklist, tasks: s.tasks.filter(t => coversShift(t.shifts, shift)).map(t => ({ ...t, no: String(++n) })) }))
    .filter(s => s.tasks.length);
  return { role: l.role, shift, sections, tasks: sections.flatMap(s => s.tasks) };
}
/** The form a person fills: their role's list for their shift ('' shift when the role has only general tasks). */
export const personList = (l: RoleList, shift: string) => shiftList(l, splitsByShift(l) ? shift : '');

/** A person's role: by role_id, else by name = designation (rows imported before roles existed). Active or not. */
export function roleFor(p: Row, roles: Row[]): Row | undefined {
  const id = (p.role_id ?? '').trim();
  return (id && roles.find(r => r.role_id === id)) || roles.find(r => k(r.name) && k(r.name) === k(p.designation));
}

/** Next permanent ID: R001, CL001, T0001. Gaps are never reused. */
export function nextId(rows: Row[], col: string, prefix: string, width: number): string {
  const re = new RegExp(`^${prefix}(\\d+)$`);
  const max = Math.max(0, ...rows.map(r => Number(re.exec(r[col] ?? '')?.[1] ?? 0)));
  return prefix + String(max + 1).padStart(width, '0');
}
export const newRoleId = (rows: Row[]) => nextId(rows, 'role_id', 'R', 3);
export const newChecklistId = (rows: Row[]) => nextId(rows, 'checklist_id', 'CL', 3);
export const newTaskId = (rows: Row[]) => nextId(rows, 'task_id', 'T', 4);

/**
 * Old one-list-per-designation rows (designation, task_no, task, frequency, shifts, mandatory, active) -> the role model.
 * Each designation becomes a role and a checklist of the same name, assigned to it. A role or checklist whose name is
 * already in `have` is reused / left alone, so running it twice adds nothing. Returns only the rows to append.
 */
export function fromDesignations(legacy: Row[], have: Model): Model {
  const add: Model = { Roles: [], Checklists: [], Tasks: [], Assignments: [] };
  const all = (t: keyof Model) => [...have[t], ...add[t]];
  const first = new Map<string, string>(); // first spelling wins, like the Apps Script migration
  legacy.filter(r => (r.designation ?? '').trim() && (r.task ?? '').trim())
    .forEach(r => { if (!first.has(k(r.designation))) first.set(k(r.designation), r.designation.trim()); });
  const names = [...first.values()];
  for (const name of names) {
    let role = all('Roles').find(r => k(r.name) === k(name));
    if (!role) add.Roles.push(role = { role_id: newRoleId(all('Roles')), name, active: 'Y' });
    if (all('Checklists').some(c => k(c.name) === k(name))) continue; // already there: never overwritten
    const cl = { checklist_id: newChecklistId(all('Checklists')), name, active: 'Y' };
    add.Checklists.push(cl);
    add.Assignments.push({ checklist_id: cl.checklist_id, role_id: role.role_id, active: 'Y' });
    legacy.filter(r => k(r.designation) === k(name) && (r.task ?? '').trim())
      .sort((a, b) => (Number(a.task_no) || 0) - (Number(b.task_no) || 0))
      .forEach((r, i) => add.Tasks.push({ task_id: newTaskId(all('Tasks')), checklist_id: cl.checklist_id,
        order: String(i + 1), task: r.task.trim(), frequency: r.frequency ?? '', shifts: r.shifts || 'All',
        mandatory: r.mandatory ?? '', active: isOn(r) ? 'Y' : 'N' }));
  }
  return add;
}

/** Pasted lines -> task texts. Drops blank lines and leading numbering or bullets ("1. ", "2) ", "- ", "• "). Not text: no tasks. */
export function pastedTasks(v: unknown): string[] {
  const lines = typeof v === 'string' ? v.split(/\r?\n/) : Array.isArray(v) ? v.filter((l): l is string => typeof l === 'string') : [];
  return lines.map(l => l.replace(/^\s*(\d{1,3}[.)]|[-*•])\s+/, '').trim().replace(/\s+/g, ' ')).filter(Boolean);
}
