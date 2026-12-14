'use client';
// Logins: create, reset password, disable/enable (never delete), unlock. Passwords go to Supabase only, never the sheet.
import { useState } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { useAct, useData } from '@/components/live.tsx';
import { Card, Notice, PageTitle, btn, btnPrimary, input } from '@/components/ui.tsx';
import { ROLES, type Row } from '@/lib/schema.ts';
import { ask } from '@/components/dialog.tsx';

export default function Logins() {
  const { data, user, fetchedAt } = useData();
  const { busy, msg, act } = useAct();
  const blank = { email: '', role: 'manager', manager_id: '', password: '' };
  const [nu, setNu] = useState(blank);
  return (
    <>
      <PageTitle sub="Who can sign in to the dashboard. A disabled login is signed out on its next click; its row and history stay.">Logins</PageTitle>
      <Notice msg={msg} />
      <Card title="Add a login, or reset a password">
        <form className="grid gap-2 sm:grid-cols-5" onSubmit={async e => {
          e.preventDefault();
          if (await act({ action: 'user.save', ...nu }, `Saved ${nu.email}${nu.password ? ' with the new password' : ''}`)) setNu(blank);
        }}>
          <input className={input} type="email" required placeholder="Email" aria-label="Email" value={nu.email} onChange={e => setNu({ ...nu, email: e.target.value })} />
          <select className={input} aria-label="Role" value={nu.role} onChange={e => setNu({ ...nu, role: e.target.value })}>
            {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
          <input className={input} placeholder="Manager title (managers only)" aria-label="Manager title" value={nu.manager_id}
            required={nu.role === 'manager'} onChange={e => setNu({ ...nu, manager_id: e.target.value })} />
          <input className={input} type="password" autoComplete="new-password" minLength={10} placeholder="Password (new login, or to reset)" aria-label="Password"
            value={nu.password} onChange={e => setNu({ ...nu, password: e.target.value })} />
          <button className={btnPrimary} disabled={busy}>Add or update</button>
        </form>
      </Card>
      <div className="mt-4">
        <DataTable name="logins" rows={data.Users} cols={[
          { key: 'email', label: 'Email' }, { key: 'role', label: 'Role', filter: true }, { key: 'manager_id', label: 'Manager title' },
          { key: 'failed_logins', label: 'Failed sign-ins' },
          { key: 'locked_until', label: 'Locked until', render: (r: Row) => (r.locked_until ?? '') > fetchedAt
            ? <span className="flex items-center gap-2">{r.locked_until.slice(11, 16)}
                <button className={btn} disabled={busy} onClick={() => void act({ action: 'user.unlock', email: r.email }, `Unlocked ${r.email}`)}>Unlock</button></span>
            : <span className="text-mute">–</span> },
          { key: 'active', label: 'Access', filter: true, render: (r: Row) => {
            const on = !/^(n|no)$/i.test((r.active ?? '').trim());
            if (r.email.toLowerCase() === user.email) return 'on (you)';
            return <span className="flex items-center gap-2">{on ? 'on' : 'disabled'}
              <button className={btn} disabled={busy} onClick={async () => {
                if (on && !(await ask(`Disable ${r.email}? They are signed out on their next click; the row and history stay.`))) return;
                void act({ action: 'user.active', email: r.email, active: !on }, `${on ? 'Disabled' : 'Enabled'} ${r.email}`);
              }}>{on ? 'Disable' : 'Enable'}</button></span>;
          } },
        ]} />
      </div>
    </>
  );
}
