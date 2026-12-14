'use client';
// Admin Panel → People: add, edit, deactivate/reactivate (never delete), bulk edit, and roles. ?edit=<id> opens a person
// (Needs attention links here). Every change is checked on the server and written to the Audit log.
import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { EmployeeForm } from '@/components/EmployeeForm.tsx';
import { useAct, useData } from '@/components/live.tsx';
import { RolesCard } from '@/components/RolesCard.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnPrimary, input } from '@/components/ui.tsx';
import { isOn } from '@/lib/checklists.ts';
import { isActive, key } from '@/lib/metrics.ts';
import { DAYS } from '@/lib/people.ts';
import type { Row } from '@/lib/schema.ts';
import { ask } from '@/components/dialog.tsx';

export default function AdminPeople() {
  return <Suspense><People /></Suspense>; // useSearchParams needs a Suspense boundary
}

function People() {
  const { data } = useData();
  const { busy, msg, act } = useAct();
  const editId = useSearchParams().get('edit');
  const [editing, setEditing] = useState<{ row: Row; isNew: boolean } | null>(() => {
    const p = editId ? data.People.find(r => key(r.employee_id) === key(editId)) : undefined;
    return p ? { row: p, isNew: false } : null;
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const flip = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function toggle(r: Row) {
    const on = isActive(r.active);
    if (on && !(await ask(`Deactivate ${r.name || r.employee_id}? They get no reminders and drop off the counts until reactivated. Nothing is deleted.`))) return;
    await act({ action: 'employee.active', employee_id: r.employee_id, active: !on }, `${on ? 'Deactivated' : 'Reactivated'} ${r.employee_id}`);
  }

  return (
    <>
      <PageTitle sub="People are never deleted: deactivate them instead. Changes reach forms, person tabs and reminders within 5 minutes."
        right={<button className={btnPrimary} onClick={() => setEditing({ row: { active: 'yes', shift_type: 'General' }, isNew: true })}>Add person</button>}>People</PageTitle>
      <Notice msg={msg} />
      {editing && <div className="mb-4"><EmployeeForm key={editing.row.employee_id ?? 'new'} initial={editing.row} isNew={editing.isNew} onDone={() => setEditing(null)} /></div>}
      {picked.size > 0 && <BulkBar ids={[...picked]} busy={busy} onDone={() => setPicked(new Set())} act={act} />}
      <DataTable name="people" rows={data.Employees} toolbar={<span className="flex gap-1">
        <button className={btn} onClick={() => setPicked(new Set(data.Employees.map(e => e.employee_id)))}>Select all</button>
        {picked.size > 0 && <button className={btn} onClick={() => setPicked(new Set())}>Clear ({picked.size})</button>}</span>}
        cols={[
          { key: '_pick', label: '', render: r => <input type="checkbox" aria-label={`Select ${r.employee_id}`} checked={picked.has(r.employee_id)} onChange={() => flip(r.employee_id)} /> },
          { key: 'employee_id', label: 'ID' },
          { key: 'name', label: 'Name' },
          { key: 'designation', label: 'Role', filter: true },
          { key: 'shift', label: 'Shift', filter: true },
          { key: 'weekly_off', label: 'Off' },
          { key: 'manager_id', label: 'Manager', filter: true },
          { key: 'phone', label: 'WhatsApp' },
          { key: 'untracked', label: 'Reminders', filter: true, render: r => r.untracked ? <span className="text-mute">off: {r.untracked}</span> : 'on' },
          { key: 'active', label: 'Active', filter: true, render: r => <Badge value={r.active} /> },
          { key: '_actions', label: '', render: r => (
            <span className="flex gap-1 whitespace-nowrap">
              <button className={btn} disabled={busy} onClick={() => { setEditing({ row: data.People.find(p => key(p.employee_id) === key(r.employee_id)) ?? r, isNew: false }); window.scrollTo({ top: 0 }); }}>Edit</button>
              <button className={btn} disabled={busy} onClick={() => void toggle(r)}>{isActive(r.active) ? 'Deactivate' : 'Reactivate'}</button>
            </span>) },
        ]} />
      <div className="mt-6"><RolesCard editable /></div>
    </>
  );
}

const KEEP = '';
function BulkBar({ ids, busy, onDone, act }: { ids: string[]; busy: boolean; onDone: () => void; act: ReturnType<typeof useAct>['act'] }) {
  const { data } = useData();
  const [set, setSet] = useState<Record<string, string>>({});
  const opts = useMemo(() => ({
    role_id: data.Roles.filter(r => r.role_id && isOn(r)).map(r => [r.role_id, r.name]),
    shift_type: [['General', 'General'], ['Rotating', 'Rotating']],
    current_shift: data.Shifts.filter(s => s.shift && isOn(s)).map(s => [s.shift, s.shift]),
    weekly_off: DAYS.map(d => [d, d]),
    reporting_manager: data.Managers.filter(m => m.title && isOn(m)).map(m => [m.title, m.title]),
    active: [['yes', 'Active'], ['no', 'Inactive']],
  }), [data]);
  const labels: Record<string, string> = { role_id: 'Role', shift_type: 'Shift type', current_shift: 'Current shift', weekly_off: 'Weekly off', reporting_manager: 'Manager', active: 'Active' };
  const chosen = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== KEEP));
  return (
    <Card title={`Change ${ids.length} selected ${ids.length === 1 ? 'person' : 'people'}`} className="mb-4">
      <form className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6" onSubmit={async e => {
        e.preventDefault();
        const what = Object.keys(chosen).map(k => `${labels[k]} → ${(opts[k as keyof typeof opts].find(o => o[0] === chosen[k]) ?? [])[1]}`).join(', ');
        if (!(await ask(`Set ${what} for ${ids.length} people? Each change is written to the Audit log.`))) return;
        if (await act({ action: 'people.bulk', ids, set: chosen }, `Updated ${ids.length} people: ${what}`)) { setSet({}); onDone(); }
      }}>
        {Object.entries(opts).map(([k, list]) => (
          <label key={k} className="text-sm"><span className="mb-1 block text-mute">{labels[k]}</span>
            <select className={input} value={set[k] ?? KEEP} onChange={e => setSet({ ...set, [k]: e.target.value })}>
              <option value={KEEP}>Keep as is</option>
              {list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
        ))}
        <div className="flex items-end gap-2 sm:col-span-3 lg:col-span-6">
          <button className={btnPrimary} disabled={busy || !Object.keys(chosen).length}>Apply to {ids.length}</button>
          <button type="button" className={btn} onClick={onDone}>Cancel</button>
          <span className="text-xs text-mute">Every selected person is checked first; if one cannot take the change, nothing is saved.</span>
        </div>
      </form>
    </Card>
  );
}
