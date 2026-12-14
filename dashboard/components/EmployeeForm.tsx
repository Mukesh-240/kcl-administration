'use client';
// Add or edit one person (People tab). Used by the People page and by Needs attention.
import { useState } from 'react';
import { postJSON, useData } from '@/components/live.tsx';
import { Card, btn, btnPrimary, input } from '@/components/ui.tsx';
import { isOn, roleFor } from '@/lib/checklists.ts';
import { isActive, key } from '@/lib/metrics.ts';
import { DAYS } from '@/lib/people.ts';
import type { Row } from '@/lib/schema.ts';

const TEXT_FIELDS = [
  ['employee_id', 'Employee ID'], ['name', 'Name'], ['phone', 'WhatsApp (10 digits, or 91…)'],
  ['department', 'Department'],
] as const;

export function EmployeeForm({ initial, isNew, onDone }: { initial: Row; isNew: boolean; onDone: () => void }) {
  const { data, refresh } = useData();
  // Rows from before roles have only a designation: preselect the role with that name.
  const [e, setE] = useState<Row>(() => ({ ...initial, role_id: initial.role_id || roleFor(initial, data.Roles)?.role_id || '' }));
  const roles = data.Roles.filter(r => r.role_id && (isOn(r) || r.role_id === e.role_id));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lists: [string, string, string[]][] = [
    ['shift_type', 'Shift type', ['General', 'Rotating']],
    ['current_shift', 'Current shift (Rotating)', data.Shifts.map(s => s.shift).filter(Boolean)],
    ['weekly_off', 'Weekly off', DAYS],
    ['night_eligible', 'Can work night shift', ['Y', 'N']],
    ['reporting_manager', 'Reporting manager', data.Managers.map(m => m.title).filter(Boolean)],
  ];

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true); setError('');
    try {
      await postJSON('/api/admin', { action: 'employee.save', isNew, employee: e });
      await refresh();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally { setBusy(false); }
  }

  return (
    <Card title={isNew ? 'Add person' : `Edit ${initial.name || initial.employee_id}`}>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TEXT_FIELDS.map(([k, label]) => (
          <label key={k} className="text-sm">
            <span className="mb-1 block text-mute">{label}</span>
            <input className={input} value={e[k] ?? ''} disabled={k === 'employee_id' && !isNew}
              inputMode={k === 'phone' ? 'numeric' : undefined} required={k === 'employee_id' || k === 'name'}
              onChange={ev => setE({ ...e, [k]: ev.target.value })} />
          </label>
        ))}
        <label className="text-sm">
          <span className="mb-1 block text-mute">Role (sets the checklists)</span>
          <select className={input} value={e.role_id ?? ''} onChange={ev => setE({ ...e, role_id: ev.target.value })}>
            <option value="">{e.designation && !e.role_id ? `${e.designation} (not a role)` : '–'}</option>
            {roles.map(r => <option key={r.role_id} value={r.role_id}>{r.name}{isOn(r) ? '' : ' (off)'}</option>)}
          </select>
        </label>
        {lists.map(([k, label, options]) => {
          // Keep a value the sheet already has even if it is not in the list, so saving never silently clears it.
          const all = e[k] && !options.some(o => key(o) === key(e[k])) ? [...options, e[k]] : options;
          return (
            <label key={k} className="text-sm">
              <span className="mb-1 block text-mute">{label}</span>
              <select className={input} value={e[k] ?? ''} onChange={ev => setE({ ...e, [k]: ev.target.value })}>
                <option value="">–</option>
                {all.map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          );
        })}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isActive(e.active ?? 'yes')} onChange={ev => setE({ ...e, active: ev.target.checked ? 'yes' : 'no' })} />
          Active
        </label>
        <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-3">
          <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={btn} onClick={onDone}>Cancel</button>
          {error && <span role="alert" className="text-sm text-bad">{error}</span>}
        </div>
      </form>
    </Card>
  );
}
