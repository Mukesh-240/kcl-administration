'use client';
// Roles on the People page: create, rename, switch off/on (never delete). Which checklists a role gets is set on Checklists.
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, btn, btnPrimary, input } from '@/components/ui.tsx';
import { isOn, roleLists } from '@/lib/checklists.ts';
import { ask } from '@/components/dialog.tsx';

export function RolesCard({ editable = false }: { editable?: boolean }) {
  const { data, user } = useData();
  const owner = editable && user.role === 'owner';
  const { busy, msg, act } = useAct();
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const lists = useMemo(() => roleLists(data), [data]);
  const people = (id: string) => data.Employees.filter(e => e.role_id === id && e.active === 'yes').length;

  return (
    <Card title={<span id="roles">Roles</span>} right={<Link href={owner ? '/admin/checklists' : '/checklists'} className="text-sm text-accent hover:underline">{owner ? 'Give checklists to roles →' : 'Checklists →'}</Link>}>
      <Notice msg={msg} />
      {owner && (
        <form className="mb-3 flex max-w-md gap-2" onSubmit={async e => { e.preventDefault(); if (await act({ action: 'role.save', name }, `Created role "${name}"`)) setName(''); }}>
          <input className={input} required maxLength={80} placeholder="New role, e.g. Night supervisor" aria-label="New role name" value={name} onChange={e => setName(e.target.value)} />
          <button className={`${btnPrimary} shrink-0`} disabled={busy}>Add role</button>
        </form>
      )}
      <ul className="divide-y divide-line">
        {data.Roles.filter(r => r.role_id).map(r => {
          const on = isOn(r), n = people(r.role_id), l = lists.get(r.role_id);
          return (
            <li key={r.role_id} className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 ${on ? '' : 'opacity-60'}`}>
              {edit?.id === r.role_id ? (
                <form className="flex flex-1 gap-2" onSubmit={async e => { e.preventDefault(); if (await act({ action: 'role.save', role_id: r.role_id, name: edit.name }, 'Role renamed')) setEdit(null); }}>
                  <input className={input} autoFocus maxLength={80} aria-label="Role name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
                  <button className={btnPrimary} disabled={busy}>Save</button>
                  <button type="button" className={btn} onClick={() => setEdit(null)}>Cancel</button>
                </form>
              ) : (
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">{r.name}{!on && <Badge value="off" />}</div>
                  <div className="text-xs text-mute">{n} active {n === 1 ? 'person' : 'people'} · {l?.sections.length
                    ? `${l.sections.map(s => s.checklist.name).join(', ')} (${l.tasks.length} tasks)`
                    : <span className="text-bad">no checklist: no reminders</span>}</div>
                </div>
              )}
              {owner && edit?.id !== r.role_id && (
                <span className="flex basis-full gap-1 sm:basis-auto">
                  <button className={btn} disabled={busy} onClick={() => setEdit({ id: r.role_id, name: r.name })}>Rename</button>
                  <button className={btn} disabled={busy} onClick={async () => {
                    if (on && !(await ask(`Switch off "${r.name}"? ${n} active ${n === 1 ? 'person stops' : 'people stop'} getting reminders until it is back on. Nothing is deleted.`))) return;
                    void act({ action: 'role.active', role_id: r.role_id, active: !on }, `"${r.name}" switched ${on ? 'off' : 'on'}`);
                  }}>{on ? 'Switch off' : 'Switch on'}</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
