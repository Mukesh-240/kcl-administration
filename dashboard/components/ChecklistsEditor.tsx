'use client';
// Checklists: many named checklists, each given to any number of roles. Editable in the Admin Panel (owner); read-only
// on the dashboard (owner, MD). Managers get none of these tabs from the server. Every change is checked on the server
// and written to the Audit log.
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, ListChecks, PencilSimple } from '@phosphor-icons/react';
import { FormPreview } from '@/components/FormPreview.tsx';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, Segmented, btn, btnOn, btnPrimary, input } from '@/components/ui.tsx';
import { FREQUENCIES, checklistTasks, isOn, pastedTasks, roleLists, shiftList, splitsByShift, type RoleList } from '@/lib/checklists.ts';
import type { Row } from '@/lib/schema.ts';
import { ask, askText } from '@/components/dialog.tsx';

type TaskDraft = { task_id?: string; task: string; frequency: string; shifts: string[]; mandatory: boolean };
type Act = (body: Record<string, unknown>, done: string) => Promise<boolean>;
const blankTask: TaskDraft = { task: '', frequency: 'Daily', shifts: [], mandatory: false };
const isMandatory = (t: Row) => /^y/i.test(t.mandatory ?? '');

export function ChecklistsEditor({ editable }: { editable: boolean }) {
  const { data, user } = useData();
  const owner = editable && user.role === 'owner'; // the server checks the owner again on every change
  const { busy, msg, act } = useAct();
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [pick, setPick] = useState(''); // a checklist ID, or the name of one just created (its ID comes with the next read)
  const [creating, setCreating] = useState(false);
  const lists = useMemo(() => roleLists(data), [data]);
  if (user.role === 'manager') return <p className="text-sm text-mute">Only the owner and MD see checklists.</p>;

  const all = data.Checklists.filter(c => c.checklist_id);
  const cur = all.find(c => c.checklist_id === pick) ?? all.find(c => c.name === pick) ?? all[0];
  const rolesOf = (id: string) => data.Assignments.filter(a => a.checklist_id === id && isOn(a))
    .map(a => data.Roles.find(r => r.role_id === a.role_id)).filter((r): r is Row => !!r);
  const lastBuild = data.Forms.map(f => f.built_at ?? '').sort().at(-1);

  return (
    <>
      <PageTitle sub={owner ? 'Saved changes reach the Google Forms and person tabs within 5 minutes.' : 'View only. Change checklists in the Admin Panel.'}
        right={owner && <span className="flex flex-wrap gap-2">
          {!creating && <button className={btnPrimary} onClick={() => { setCreating(true); setView('edit'); }}>New checklist</button>}
          <button className={btn} disabled={busy} onClick={() => void act({ action: 'build.now' }, 'Rebuild requested: forms and person tabs update within 5 minutes.')}>Rebuild now</button>
        </span>}>
        Checklists
      </PageTitle>
      <Notice msg={msg} />
      {owner && creating && <CreateChecklist busy={busy} act={act} onDone={made => { setCreating(false); if (made) setPick(made); }} />}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={view} onChange={setView} options={[{ v: 'edit', label: 'Checklists' }, { v: 'preview', label: 'Form preview' }]} />
        <span className="text-xs text-mute">Forms last built {lastBuild || 'never'}</span>
      </div>

      {view === 'preview' ? <Preview lists={lists} forms={data.Forms} roles={data.Roles} /> : (
        <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
          <Card title={`${all.length} checklists`} flush>
            <ul className="divide-y divide-line">
              {all.map(c => {
                const n = checklistTasks(data.Tasks, c.checklist_id).length, on = c.checklist_id === cur?.checklist_id;
                return (
                  <li key={c.checklist_id}>
                    <button onClick={() => setPick(c.checklist_id)} aria-current={on || undefined}
                      className={`w-full px-5 py-3 text-left transition-colors hover:bg-hover ${on ? 'bg-accent-soft' : ''} ${isOn(c) ? '' : 'opacity-50'}`}>
                      <span className="flex items-center gap-2 text-sm font-medium"><ListChecks size={16} className="text-mute" aria-hidden />{c.name}{!isOn(c) && <Badge value="off" />}</span>
                      <span className="mt-0.5 block text-xs text-mute">{n} tasks · {rolesOf(c.checklist_id).map(r => r.name).join(', ') || 'no roles'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
          {/* On a phone the open checklist comes first, above the list; on a laptop it sits to the right. */}
          <div className="min-w-0 max-lg:order-first">
            {cur ? <Editor key={cur.checklist_id} c={cur} owner={owner} busy={busy} act={act} assigned={rolesOf(cur.checklist_id)} /> : <Card><p className="text-sm text-mute">No checklists yet.</p></Card>}
          </div>
        </div>
      )}
    </>
  );
}

/** One screen: name, tasks pasted one per line, roles, Save and publish. Calls onDone(name) when published, onDone(null) on Cancel. */
function CreateChecklist({ busy, act, onDone }: { busy: boolean; act: Act; onDone: (made: string | null) => void }) {
  const { data } = useData();
  const [name, setName] = useState('');
  const [tasks, setTasks] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [newRole, setNewRole] = useState('');
  const lines = pastedTasks(tasks);
  const roles = data.Roles.filter(r => r.role_id && isOn(r));
  const people = (roleId: string) => data.Employees.filter(e => e.role_id === roleId && e.active === 'yes').length;
  const flip = (id: string) => setRoleIds(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]));
  const picked = [...roles.filter(r => roleIds.includes(r.role_id)).map(r => r.name), ...(newRole.trim() ? [`${newRole.trim()} (new role)`] : [])].join(', ');
  const hasRole = roleIds.length > 0 || !!newRole.trim();

  async function publish() {
    const n = name.trim();
    if (!(await ask(`Publish "${n}" with ${lines.length} ${lines.length === 1 ? 'task' : 'tasks'} to ${picked}? It appears on their forms within 5 minutes.`, 'Publish'))) return;
    if (await act({ action: 'checklist.create', name: n, tasks, role_ids: roleIds, new_role: newRole }, `Published "${n}": ${lines.length} tasks for ${picked}. Forms update within 5 minutes.`)) onDone(n);
  }
  return (
    <Card title="New checklist" className="mb-4">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void publish(); }}>
        <label className="block text-sm"><span className="mb-1 block font-medium">Name</span>
          <input className={input} required autoFocus maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Night closing" /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Tasks, one per line</span>
          <textarea className={`${input} h-auto min-h-40 py-2`} required value={tasks} onChange={e => setTasks(e.target.value)}
            placeholder={'Lock the main gate\nSwitch off the shop-floor lights\nSign the security register'} />
          <span className="mt-1 block text-xs text-mute">{lines.length} {lines.length === 1 ? 'task' : 'tasks'}. Each is Daily, all shifts, mandatory; numbering like “1.” is removed. Change any task afterwards in the checklist.</span></label>
        <fieldset className="text-sm"><legend className="mb-2 font-medium">Give to roles</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {roles.map(r => <label key={r.role_id} className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4" checked={roleIds.includes(r.role_id)} onChange={() => flip(r.role_id)} />
              {r.name} <span className="text-xs text-mute">({people(r.role_id)})</span></label>)}
          </div>
          <label className="mt-3 flex max-w-md items-center gap-2"><span className="shrink-0 text-mute">New role</span>
            <input className={input} maxLength={80} value={newRole} onChange={e => setNewRole(e.target.value)} placeholder="e.g. Operations Head (optional)" /></label>
          <span className="mt-1 block text-xs text-mute">Created with this checklist. Put people in it on People &amp; roles.</span>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <button className={btnPrimary} disabled={busy || !name.trim() || !lines.length || !hasRole}>{busy ? 'Publishing…' : 'Save and publish'}</button>
          <button type="button" className={btn} onClick={() => onDone(null)}>Cancel</button>
          {(!lines.length || !hasRole) && <span className="text-xs text-mute">Needs a name, at least one task and a role.</span>}
        </div>
      </form>
    </Card>
  );
}

function Editor({ c, owner, busy, act, assigned }: { c: Row; owner: boolean; busy: boolean; act: Act; assigned: Row[] }) {
  const { data } = useData();
  const [name, setName] = useState(c.name);
  const [editing, setEditing] = useState<TaskDraft | null>(null);
  const tasks = checklistTasks(data.Tasks, c.checklist_id, true);
  const active = tasks.filter(isOn), off = tasks.filter(t => !isOn(t));
  const id = c.checklist_id, on = isOn(c);
  const people = (roleId: string) => data.Employees.filter(e => e.role_id === roleId && e.active === 'yes').length;
  const has = (r: Row) => assigned.some(a => a.role_id === r.role_id);

  async function toggleRole(r: Row) {
    if (has(r) && !(await ask(`Take "${c.name}" off ${r.name}? Its question leaves their form; past answers are kept.`))) return;
    void act({ action: 'assign.set', checklist_id: id, role_id: r.role_id, on: !has(r) }, `${has(r) ? 'Removed from' : 'Given to'} ${r.name}`);
  }
  async function toggleList() {
    if (on && !(await ask(`Switch off "${c.name}"? It leaves every role's form until switched back on. Nothing is deleted.`))) return;
    void act({ action: 'checklist.active', checklist_id: id, active: !on }, `"${c.name}" switched ${on ? 'off' : 'on'}`);
  }
  const saveTask = async (d: TaskDraft, extra: Record<string, unknown>, done: string) => {
    if (await act({ action: 'task.save', ...extra, ...d, shifts: d.shifts.join(', ') }, done)) setEditing(null);
  };

  return (
    <div className="space-y-4">
      <Card title={owner ? undefined : c.name} right={owner && (
        <span className="flex flex-wrap gap-2">
          <button className={btn} disabled={busy} onClick={async () => {
            const n = await askText('Name for the copy', `${c.name} (copy)`);
            if (n) void act({ action: 'checklist.copy', checklist_id: id, name: n }, `Copied to "${n}", switched off (roles not copied)`);
          }}><Copy size={14} aria-hidden />Copy</button>
          <button className={btn} disabled={busy} onClick={toggleList}>{on ? 'Switch off' : 'Switch on'}</button>
        </span>
      )}>
        {owner && (
          <form className="mb-4 flex gap-2" onSubmit={e => { e.preventDefault(); void act({ action: 'checklist.save', checklist_id: id, name }, 'Renamed'); }}>
            <input className={`${input} text-base font-semibold`} aria-label="Checklist name" maxLength={80} value={name} onChange={e => setName(e.target.value)} />
            <button className={btn} disabled={busy || name.trim() === c.name}>Rename</button>
          </form>
        )}
        {!on && <p className="mb-3 rounded-md bg-card2 px-3 py-2 text-sm text-mute ring-1 ring-line">Switched off: staff do not see it. Add tasks and roles, then <b>Switch on</b>.</p>}
        <div className="text-xs font-medium text-mute">Given to roles (active people)</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {data.Roles.filter(r => r.role_id && (isOn(r) || has(r))).map(r => owner
            ? <button key={r.role_id} className={has(r) ? btnOn : btn} disabled={busy} aria-pressed={has(r)} onClick={() => toggleRole(r)}>
                {has(r) ? '✓ ' : '+ '}{r.name} <span className="opacity-60">({people(r.role_id)})</span></button>
            : has(r) && <Badge key={r.role_id} value={r.name} />)}
        </div>
      </Card>

      <Card title={`Tasks (${active.length})`} right={owner && !editing && <button className={btnPrimary} onClick={() => setEditing({ ...blankTask })}>Add task</button>}>
        {editing && !editing.task_id && <TaskForm draft={editing} busy={busy} onCancel={() => setEditing(null)} onSave={d => saveTask(d, { checklist_id: id }, 'Task added')} />}
        {!active.length && !editing && <p className="text-sm text-mute">No tasks yet. A checklist with no tasks does not appear on any form.</p>}
        <ol className="divide-y divide-line">
          {active.map((t, i) => editing?.task_id === t.task_id
            ? <li key={t.task_id} className="py-3"><TaskForm draft={editing} busy={busy} onCancel={() => setEditing(null)} onSave={d => saveTask(d, {}, 'Task saved')} /></li>
            : <li key={t.task_id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3 sm:flex-nowrap">
                <span className="w-6 shrink-0 pt-0.5 text-right text-sm tabular-nums text-mute">{i + 1}.</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{t.task}{isMandatory(t) && <span className="text-bad" title="Mandatory"> *</span>}</p>
                  <p className="mt-0.5 text-xs text-mute">{t.frequency || 'Daily'} · shifts {t.shifts || 'All'}{isMandatory(t) ? ' · mandatory' : ''}</p>
                </div>
                {owner && (
                  <span className="flex basis-full gap-1 pl-9 sm:shrink-0 sm:basis-auto sm:pl-0">
                    <button className={btn} disabled={busy || i === 0} aria-label={`Move task ${i + 1} up`} onClick={() => void act({ action: 'task.move', task_id: t.task_id, dir: 'up' }, 'Moved up')}><ArrowUp size={14} aria-hidden /></button>
                    <button className={btn} disabled={busy || i === active.length - 1} aria-label={`Move task ${i + 1} down`} onClick={() => void act({ action: 'task.move', task_id: t.task_id, dir: 'down' }, 'Moved down')}><ArrowDown size={14} aria-hidden /></button>
                    <button className={btn} disabled={busy} aria-label={`Edit task ${i + 1}`} onClick={() => setEditing({ task_id: t.task_id, task: t.task, frequency: t.frequency || 'Daily',
                      shifts: !t.shifts || /^all$/i.test(t.shifts) ? [] : t.shifts.split(/\s*,\s*/), mandatory: isMandatory(t) })}><PencilSimple size={14} aria-hidden /></button>
                    <button className={btn} disabled={busy} onClick={async () => {
                      if ((await ask(`Switch off "${t.task}"? It leaves the form; past records keep it.`))) void act({ action: 'task.active', task_id: t.task_id, active: false }, 'Task switched off');
                    }}>Off</button>
                  </span>
                )}
              </li>)}
        </ol>
        {off.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-mute">{off.length} switched off</summary>
            <ul className="mt-2 space-y-1">
              {off.map(t => <li key={t.task_id} className="flex items-center gap-2 text-mute">
                <span className="flex-1 line-through">{t.task}</span>
                {owner && <button className={btn} disabled={busy} onClick={() => void act({ action: 'task.active', task_id: t.task_id, active: true }, 'Task switched on')}>Switch on</button>}
              </li>)}
            </ul>
          </details>
        )}
      </Card>
    </div>
  );
}

function TaskForm({ draft, busy, onSave, onCancel }: { draft: TaskDraft; busy: boolean; onSave: (d: TaskDraft) => void; onCancel: () => void }) {
  const { data } = useData();
  const [d, setD] = useState(draft);
  const shifts = data.Shifts.filter(s => s.shift && isOn(s)).map(s => s.shift);
  const flip = (s: string) => setD({ ...d, shifts: d.shifts.includes(s) ? d.shifts.filter(x => x !== s) : [...d.shifts, s] });
  return (
    <form className="mb-3 space-y-3 rounded-md bg-card2 p-3 ring-1 ring-line" onSubmit={e => { e.preventDefault(); onSave(d); }}>
      <textarea className={`${input} h-auto min-h-16 py-2`} required maxLength={300} placeholder="What must be done" aria-label="Task" value={d.task} onChange={e => setD({ ...d, task: e.target.value })} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">Frequency
          <select className={`${input} w-auto`} value={d.frequency} onChange={e => setD({ ...d, frequency: e.target.value })}>
            {FREQUENCIES.map(f => <option key={f}>{f}</option>)}
          </select>
        </label>
        <span className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Shifts">Shifts
          {shifts.map(s => <button type="button" key={s} aria-pressed={d.shifts.includes(s)} className={d.shifts.includes(s) ? btnOn : btn} onClick={() => flip(s)}>{s}</button>)}
          {!d.shifts.length && <span className="text-xs text-mute">(none picked = every shift: a general task)</span>}
        </span>
        <label className="flex items-center gap-2"><input type="checkbox" checked={d.mandatory} onChange={e => setD({ ...d, mandatory: e.target.checked })} />Mandatory</label>
      </div>
      <div className="flex gap-2">
        <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save task'}</button>
        <button type="button" className={btn} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Preview({ lists, forms, roles }: { lists: Map<string, RoleList>; forms: Row[]; roles: Row[] }) {
  const active = roles.filter(r => lists.has(r.role_id));
  const [roleId, setRoleId] = useState(active[0]?.role_id ?? '');
  const { data } = useData();
  const [shiftPick, setShift] = useState('');
  const whole = lists.get(roleId), split = !!whole && splitsByShift(whole);
  const shiftNames = data.Shifts.filter(s => s.shift && isOn(s)).map(s => s.shift);
  const shift = split ? (shiftNames.includes(shiftPick) ? shiftPick : shiftNames[0] ?? '') : '';
  const list = whole && shiftList(whole, shift);
  const k = (v?: string) => (v ?? '').trim().toLowerCase();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label className="flex max-w-sm items-center gap-2 text-sm">Role
          <select className={input} value={roleId} onChange={e => setRoleId(e.target.value)}>
            {active.map(r => <option key={r.role_id} value={r.role_id}>{r.name} ({lists.get(r.role_id)!.tasks.length} tasks)</option>)}
          </select>
        </label>
        {split && <label className="flex items-center gap-2 text-sm">Shift
          <select className={`${input} w-auto`} value={shift} onChange={e => setShift(e.target.value)}>
            {shiftNames.map(n => <option key={n}>{n}</option>)}
          </select>
          <span className="text-xs text-mute">This role has one form per shift: some tasks are for particular shifts only.</span>
        </label>}
      </div>
      {list ? <FormPreview list={list} form={forms.find(f => f.role_id === roleId && k(f.shift) === k(shift))} /> : <p className="text-sm text-mute">No active roles.</p>}
    </div>
  );
}
