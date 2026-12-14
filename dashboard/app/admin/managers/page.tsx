'use client';
// Admin Panel → Managers: title, WhatsApp number, login email, and which shifts' summaries they get. Rename updates the
// people and logins linked to the title. Switched off, never deleted.
import Link from 'next/link';
import { useState } from 'react';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnOn, btnPrimary, input } from '@/components/ui.tsx';
import { isOn } from '@/lib/checklists.ts';
import { key } from '@/lib/metrics.ts';
import type { Row } from '@/lib/schema.ts';
import { ask, askText } from '@/components/dialog.tsx';

type Draft = { isNew: boolean; title: string; phone: string; login_email: string; gets_summary: boolean; summary_shifts: string[] };
const toDraft = (m: Row): Draft => ({ isNew: false, title: m.title, phone: m.phone ?? '', login_email: m.login_email ?? '', gets_summary: key(m.gets_summary) !== 'n',
  summary_shifts: !m.summary_shifts || /^all/i.test(m.summary_shifts) ? [] : m.summary_shifts.split(/\s*[,;/]\s*/) });

export default function Managers() {
  const { data } = useData();
  const { busy, msg, act } = useAct();
  const [edit, setEdit] = useState<Draft | null>(null);
  const team = (t: string) => data.Employees.filter(e => e.active === 'yes' && key(e.manager_id) === key(t)).length;
  const login = (m: Row) => data.Users.find(u => key(u.email) === key(m.login_email) || (u.role === 'manager' && key(u.manager_id) === key(m.title)));

  return (
    <>
      <PageTitle sub="Who gets alerts and shift summaries on WhatsApp. A manager’s login sees only their own team."
        right={!edit && <button className={btnPrimary} onClick={() => setEdit({ isNew: true, title: '', phone: '', login_email: '', gets_summary: true, summary_shifts: [] })}>Add manager</button>}>Managers</PageTitle>
      <Notice msg={msg} />
      {edit && <ManagerForm d={edit} busy={busy} onCancel={() => setEdit(null)}
        onSave={async d => { if (await act({ action: 'manager.save', ...d }, `${d.isNew ? 'Added' : 'Saved'} ${d.title}`)) setEdit(null); }} />}
      <Card flush>
        <ul className="divide-y divide-line">
          {data.Managers.filter(m => m.title).map(m => {
            const on = isOn(m), u = login(m);
            return (
              <li key={m.title} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 ${on ? '' : 'opacity-60'}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">{m.title}{!on && <Badge value="off" />}</div>
                  <div className="mt-0.5 text-xs text-mute">{team(m.title)} active people · WhatsApp {m.phone || <span className="text-bad">none</span>} ·
                    {key(m.gets_summary) === 'n' ? ' no summaries' : ` summaries: ${m.summary_shifts || 'All'}`} ·
                    {u ? ` login ${u.email}` : <> no login (<Link className="text-accent underline" href="/admin/logins">add one</Link>)</>}</div>
                </div>
                <span className="flex basis-full gap-1 sm:basis-auto">
                  <button className={btn} disabled={busy} onClick={() => setEdit(toDraft(m))}>Edit</button>
                  <button className={btn} disabled={busy} onClick={async () => {
                    const to = await askText(`New title for ${m.title}`, m.title);
                    if (!to || to === m.title) return;
                    const n = data.People.filter(p => key(p.reporting_manager) === key(m.title)).length;
                    if ((await ask(`Rename ${m.title} to ${to}? ${n} ${n === 1 ? 'person' : 'people'} and any manager login linked to it are updated too.`))) {
                      void act({ action: 'manager.rename', title: m.title, to }, `${m.title} renamed to ${to}`);
                    }
                  }}>Rename</button>
                  <button className={btn} disabled={busy} onClick={async () => {
                    if (on && !(await ask(`Switch off ${m.title}? They get no alerts or summaries. Their people keep them as manager.`))) return;
                    void act({ action: 'manager.active', title: m.title, active: !on }, `${m.title} switched ${on ? 'off' : 'on'}`);
                  }}>{on ? 'Switch off' : 'Switch on'}</button>
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}

function ManagerForm({ d: init, busy, onSave, onCancel }: { d: Draft; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const { data } = useData();
  const [d, setD] = useState(init);
  const shifts = data.Shifts.filter(s => s.shift && isOn(s)).map(s => s.shift);
  const flip = (s: string) => setD({ ...d, summary_shifts: d.summary_shifts.includes(s) ? d.summary_shifts.filter(x => x !== s) : [...d.summary_shifts, s] });
  return (
    <Card title={d.isNew ? 'Add manager' : `Edit ${d.title}`} className="mb-4">
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={e => { e.preventDefault(); onSave(d); }}>
        <label className="text-sm"><span className="mb-1 block text-mute">Title (as in People’s “reporting manager”)</span>
          <input className={input} required disabled={!d.isNew} maxLength={100} placeholder="SCM Head" value={d.title} onChange={e => setD({ ...d, title: e.target.value })} /></label>
        <label className="text-sm"><span className="mb-1 block text-mute">WhatsApp number</span>
          <input className={input} inputMode="tel" placeholder="10-digit mobile" value={d.phone} onChange={e => setD({ ...d, phone: e.target.value })} /></label>
        <label className="text-sm"><span className="mb-1 block text-mute">Login email (optional)</span>
          <input className={input} type="email" value={d.login_email} onChange={e => setD({ ...d, login_email: e.target.value })} /></label>
        <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-3">
          <label className="flex items-center gap-2"><input type="checkbox" checked={d.gets_summary} onChange={e => setD({ ...d, gets_summary: e.target.checked })} />Gets shift summaries</label>
          {d.gets_summary && <span className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Summary shifts">for
            {shifts.map(s => <button type="button" key={s} aria-pressed={d.summary_shifts.includes(s)} className={d.summary_shifts.includes(s) ? btnOn : btn} onClick={() => flip(s)}>{s}</button>)}
            {!d.summary_shifts.length && <span className="text-xs text-mute">(none picked = all shifts)</span>}</span>}
        </div>
        <div className="flex gap-2 sm:col-span-3"><button className={btnPrimary} disabled={busy}>Save</button><button type="button" className={btn} onClick={onCancel}>Cancel</button>
          {!d.isNew && <span className="self-center text-xs text-mute">To change the title, use Rename: it updates the people and logins linked to it.</span>}</div>
      </form>
    </Card>
  );
}
