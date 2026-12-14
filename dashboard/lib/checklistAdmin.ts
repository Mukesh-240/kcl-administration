// Owner actions on Roles, Checklists, Tasks and Assignments. Validates, writes, returns Audit log rows (one per changed
// field). Never deletes: everything is switched off with active = N. The owner check is in app/api/admin/route.ts.
// Forms and person tabs follow on their own: the bot's quickBuild() rebuilds within 5 minutes of any change here.
import { FREQUENCIES, checklistTasks, newChecklistId, newRoleId, newTaskId, pastedTasks } from './checklists.ts';
import { key } from './metrics.ts';
import type { Row, Snapshot } from './schema.ts';
import { nowIST } from './time.ts';

export class BadRequest extends Error {}
const fail = (m: string): never => { throw new BadRequest(m); };

export type ModelTab = 'Roles' | 'Checklists' | 'Tasks' | 'Assignments' | 'Settings' | 'Reminders' | 'Managers' | 'Shifts' | 'Holidays' | 'People' | 'Submissions' | 'Users';
type Edit = { where: (r: Row) => boolean; patch: Record<string, string> };
export type ModelWriter = {
  appendRow(tab: ModelTab, obj: Record<string, string>): Promise<void>;
  appendRows(tab: ModelTab, objs: Record<string, string>[]): Promise<void>;
  updateMany(tab: ModelTab, edits: Edit[]): Promise<void>;
};
export type LogEntry = { action: string; target: string; field?: string; old_value?: string; new_value?: string; reason?: string };

const text = (v: unknown, name: string, max: number): string => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v == null ? '' : fail(`${name} must be text`);
  if (!s) fail(`${name} is required`);
  if (s.length > max) fail(`${name} is too long (max ${max})`);
  return s;
};
const id = (v: unknown, name: string) => (typeof v === 'string' && /^[A-Z]{1,2}\d{3,6}$/.test(v) ? v : fail(`${name} is not valid`));
const find = (rows: Row[], col: string, v: string, what: string) => rows.find(r => r[col] === v) ?? fail(`${what} ${v} not found`);
/** Names stay unique (ignoring case), so the owner can tell them apart in dropdowns and on the form. */
const unique = (rows: Row[], idCol: string, name: string, self: string | undefined, what: string) => {
  if (rows.some(r => key(r.name) === key(name) && r[idCol] !== self)) fail(`A ${what} called "${name}" already exists`);
};
const onOff = (v: unknown) => (v ? 'Y' : 'N');

/** "All", blank, or shift names from the Shifts tab, comma-separated. Returned in the Shifts spelling. */
function shiftsField(v: unknown, snap: Pick<Snapshot, 'Shifts'>): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || key(s) === 'all') return 'All';
  const names = snap.Shifts.map(x => x.shift).filter(Boolean);
  return s.split(/[,;]+/).map(x => x.trim()).filter(Boolean)
    .map(x => names.find(n => key(n) === key(x)) ?? fail(`Shift "${x}" is not in Shifts`)).join(', ');
}

/** One audit row per changed field, then a single write of just those cells. */
async function patchRow(w: ModelWriter, tab: ModelTab, old: Row, idCol: string, next: Record<string, string>, action: string): Promise<LogEntry[]> {
  const changed = Object.keys(next).filter(f => (old[f] ?? '') !== next[f]);
  if (!changed.length) fail('Nothing changed');
  await w.updateMany(tab, [{ where: r => r[idCol] === old[idCol], patch: Object.fromEntries(changed.map(f => [f, next[f]])) }]);
  return changed.map(f => ({ action, target: old[idCol], field: f, old_value: old[f] ?? '', new_value: next[f] }));
}

async function setActive(w: ModelWriter, tab: ModelTab, rows: Row[], idCol: string, b: Record<string, unknown>, what: string, action: string): Promise<LogEntry[]> {
  const old = find(rows, idCol, id(b[idCol], `${what} ID`), what);
  const active = onOff(b.active);
  if ((old.active || 'Y') === active) fail(`Already ${active === 'Y' ? 'on' : 'off'}`);
  await w.updateMany(tab, [{ where: r => r[idCol] === old[idCol], patch: { active } }]);
  return [{ action: `${action}.${active === 'Y' ? 'enable' : 'disable'}`, target: old[idCol], field: 'active', old_value: old.active ?? '', new_value: active }];
}



/**
 * One screen: name, tasks (one per line: Daily, all shifts, mandatory), roles. Saved switched on ("Save and publish").
 * Written tasks, then roles, then the checklist row last: if a write fails part way, no half-made list reaches staff.
 */
async function createChecklist(b: Record<string, unknown>, snap: Snapshot, w: ModelWriter): Promise<LogEntry[]> {
  const name = text(b.name, 'Checklist name', 80);
  unique(snap.Checklists, 'checklist_id', name, undefined, 'checklist');
  const lines = pastedTasks(b.tasks);
  if (!lines.length) fail('Add at least one task, one per line');
  if (lines.length > 100) fail('At most 100 tasks in one checklist');
  const long = lines.findIndex(t => t.length > 300);
  if (long >= 0) fail(`Task ${long + 1} is too long (max 300 characters)`);
  const ids = Array.isArray(b.role_ids) ? [...new Set(b.role_ids)] : [];
  // A new role typed on the same screen: created switched on and given this checklist. People are put in it on People.
  const roleName = typeof b.new_role === 'string' && b.new_role.trim() ? text(b.new_role, 'New role name', 80) : '';
  if (roleName) unique(snap.Roles, 'role_id', roleName, undefined, 'role');
  if (!ids.length && !roleName) fail('Tick at least one role, or type a new one');
  const roles = ids.map(r => find(snap.Roles, 'role_id', id(r, 'Role ID'), 'Role'));
  const off = roles.find(r => (r.active || 'Y') === 'N');
  if (off) fail(`Role "${off.name}" is switched off`);
  const made = roleName ? { role_id: newRoleId(snap.Roles), name: roleName, active: 'Y' } : null;
  if (made) roles.push(made);

  const cl = newChecklistId(snap.Checklists), tasks: Row[] = [];
  lines.forEach((task, i) => tasks.push({ task_id: newTaskId([...snap.Tasks, ...tasks]), checklist_id: cl, order: String(i + 1), task,
    frequency: 'Daily', shifts: 'All', mandatory: 'Y', active: 'Y' }));
  await w.appendRows('Tasks', tasks);
  if (made) await w.appendRow('Roles', made);
  await w.appendRows('Assignments', roles.map(r => ({ checklist_id: cl, role_id: r.role_id, active: 'Y' })));
  await w.appendRow('Checklists', { checklist_id: cl, name, active: 'Y' });
  return [...(made ? [{ action: 'role.add', target: made.role_id, new_value: made.name }] : []), { action: 'checklist.create', target: cl, new_value: `${name}: ${tasks.length} tasks (${tasks[0].task_id}–${tasks.at(-1)!.task_id}), roles ${roles.map(r => r.role_id).join(', ')}` }];
}

const ACTIONS = new Set(['role.save', 'role.active', 'checklist.save', 'checklist.active', 'checklist.copy', 'checklist.create',
  'task.save', 'task.active', 'task.move', 'assign.set', 'build.now']);
export const isChecklistAction = (a: unknown): boolean => typeof a === 'string' && ACTIONS.has(a);

async function saveNamed(b: Record<string, unknown>, snap: Snapshot, w: ModelWriter, tab: 'Roles' | 'Checklists'): Promise<LogEntry[]> {
  const [idCol, what, label, newId] = tab === 'Roles'
    ? ['role_id', 'role', 'Role', newRoleId] as const : ['checklist_id', 'checklist', 'Checklist', newChecklistId] as const;
  const name = text(b.name, `${label} name`, 80);
  if (!b[idCol]) {
    unique(snap[tab], idCol, name, undefined, what);
    // A new checklist starts switched off, so a half-made list never reaches staff. A new role starts on (it has no tasks yet).
    const row = { [idCol]: newId(snap[tab]), name, active: tab === 'Checklists' ? 'N' : 'Y' };
    await w.appendRow(tab, row);
    return [{ action: `${what}.add`, target: row[idCol], new_value: name }];
  }
  const old = find(snap[tab], idCol, id(b[idCol], `${label} ID`), label);
  unique(snap[tab], idCol, name, old[idCol], what);
  return patchRow(w, tab, old, idCol, { name }, `${what}.rename`);
}

export async function applyChecklistAction(b: Record<string, unknown>, snap: Snapshot, w: ModelWriter): Promise<LogEntry[]> {
  switch (b.action) {
    case 'role.save': return saveNamed(b, snap, w, 'Roles');
    case 'role.active': return setActive(w, 'Roles', snap.Roles, 'role_id', b, 'Role', 'role');
    case 'checklist.save': return saveNamed(b, snap, w, 'Checklists');
    case 'checklist.create': return createChecklist(b, snap, w);
    case 'checklist.active': return setActive(w, 'Checklists', snap.Checklists, 'checklist_id', b, 'Checklist', 'checklist');

    case 'checklist.copy': { // active tasks copied with new IDs; roles are not copied; the copy starts switched off
      const src = find(snap.Checklists, 'checklist_id', id(b.checklist_id, 'Checklist ID'), 'Checklist');
      const name = text(b.name, 'Checklist name', 80);
      unique(snap.Checklists, 'checklist_id', name, undefined, 'checklist');
      const cl = { checklist_id: newChecklistId(snap.Checklists), name, active: 'N' };
      const tasks: Row[] = [];
      checklistTasks(snap.Tasks, src.checklist_id).forEach((t, i) => tasks.push({ task_id: newTaskId([...snap.Tasks, ...tasks]),
        checklist_id: cl.checklist_id, order: String(i + 1), task: t.task, frequency: t.frequency ?? '', shifts: t.shifts ?? '',
        mandatory: t.mandatory ?? '', active: 'Y' }));
      await w.appendRow('Checklists', cl);
      await w.appendRows('Tasks', tasks);
      return [{ action: 'checklist.copy', target: cl.checklist_id, old_value: src.checklist_id, new_value: `${name} (${tasks.length} tasks)` }];
    }

    case 'task.save': {
      const next = {
        task: text(b.task, 'Task', 300),
        frequency: FREQUENCIES.find(f => key(f) === key(b.frequency)) ?? fail(`Frequency must be one of: ${FREQUENCIES.join(', ')}`),
        shifts: shiftsField(b.shifts, snap),
        mandatory: b.mandatory === true || b.mandatory === 'Y' ? 'Y' : 'N',
      };
      if (!b.task_id) {
        const cl = find(snap.Checklists, 'checklist_id', id(b.checklist_id, 'Checklist ID'), 'Checklist');
        const order = Math.max(0, ...checklistTasks(snap.Tasks, cl.checklist_id, true).map(t => Number(t.order) || 0)) + 1;
        const row = { task_id: newTaskId(snap.Tasks), checklist_id: cl.checklist_id, order: String(order), ...next, active: 'Y' };
        await w.appendRow('Tasks', row);
        return [{ action: 'task.add', target: row.task_id, new_value: `${cl.checklist_id}: ${next.task}` }];
      }
      const old = find(snap.Tasks, 'task_id', id(b.task_id, 'Task ID'), 'Task');
      return patchRow(w, 'Tasks', old, 'task_id', next, 'task.edit');
    }
    case 'task.active': return setActive(w, 'Tasks', snap.Tasks, 'task_id', b, 'Task', 'task');

    case 'task.move': { // one step up or down; renumbers the checklist 1..n and writes only the orders that changed
      const t = find(snap.Tasks, 'task_id', id(b.task_id, 'Task ID'), 'Task');
      const dir = b.dir === 'up' ? -1 : b.dir === 'down' ? 1 : fail('dir must be up or down');
      const list = checklistTasks(snap.Tasks, t.checklist_id, true);
      const i = list.findIndex(x => x.task_id === t.task_id), j = i + dir;
      if (j < 0 || j >= list.length) fail(`Already at the ${j < 0 ? 'top' : 'bottom'}`);
      const moved = list.map((x, n) => (n === i ? list[j] : n === j ? list[i] : x));
      const edits = moved.map((x, n) => ({ x, order: String(n + 1) })).filter(({ x, order }) => x.order !== order);
      await w.updateMany('Tasks', edits.map(({ x, order }) => ({ where: (r: Row) => r.task_id === x.task_id, patch: { order } })));
      return [{ action: 'task.move', target: t.task_id, field: 'order', old_value: String(i + 1), new_value: String(j + 1) }];
    }

    case 'assign.set': {
      const cl = find(snap.Checklists, 'checklist_id', id(b.checklist_id, 'Checklist ID'), 'Checklist');
      const role = find(snap.Roles, 'role_id', id(b.role_id, 'Role ID'), 'Role');
      const active = onOff(b.on), target = `${cl.checklist_id} → ${role.role_id}`;
      const same = (a: Row) => a.checklist_id === cl.checklist_id && a.role_id === role.role_id;
      const old = snap.Assignments.find(same);
      if ((old ? old.active || 'Y' : 'N') === active) fail(active === 'Y' ? 'Already assigned' : 'Not assigned');
      if (old) await w.updateMany('Assignments', [{ where: same, patch: { active } }]);
      else await w.appendRow('Assignments', { checklist_id: cl.checklist_id, role_id: role.role_id, active });
      return [{ action: active === 'Y' ? 'assign.add' : 'assign.remove', target, field: 'active', old_value: old?.active ?? '', new_value: active }];
    }

    case 'build.now': { // the bot's 5-minute check sees build_now change and rebuilds forms and person tabs
      const at = nowIST(), old = snap.Settings.find(r => key(r.key) === 'build_now');
      if (old) await w.updateMany('Settings', [{ where: r => key(r.key) === 'build_now', patch: { value: at } }]);
      else await w.appendRow('Settings', { key: 'build_now', value: at });
      return [{ action: 'build.now', target: 'forms and person tabs', old_value: old?.value ?? '', new_value: at }];
    }
    default: return fail('Unknown action');
  }
}
