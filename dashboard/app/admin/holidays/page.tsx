'use client';
// Admin Panel → Holidays: company holidays, when nobody is reminded or marked "Not submitted". Switched off, never deleted.
import { useState } from 'react';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnPrimary, input } from '@/components/ui.tsx';
import { isOn } from '@/lib/checklists.ts';
import { ask } from '@/components/dialog.tsx';

export default function Holidays() {
  const { data, fetchedAt } = useData();
  const { busy, msg, act } = useAct();
  const [f, setF] = useState({ date: '', name: '' });
  const [edit, setEdit] = useState<{ date: string; name: string } | null>(null);
  const list = [...data.Holidays].filter(h => h.date).sort((a, b) => a.date.localeCompare(b.date));
  const today = fetchedAt.slice(0, 10);
  const day = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (
    <>
      <PageTitle sub="No reminders and no “Not submitted” on these days, for everyone.">Holidays</PageTitle>
      <Notice msg={msg} />
      <Card title="Add a holiday">
        <form className="flex flex-wrap items-end gap-2" onSubmit={async e => { e.preventDefault(); if (await act({ action: 'holiday.save', isNew: true, ...f }, `Added ${f.name} on ${f.date}`)) setF({ date: '', name: '' }); }}>
          <label className="text-sm"><span className="mb-1 block text-mute">Date</span><input className={`${input} max-w-44`} type="date" required value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></label>
          <label className="min-w-48 flex-1 text-sm"><span className="mb-1 block text-mute">Name</span><input className={input} required maxLength={100} placeholder="Pongal" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
          <button className={btnPrimary} disabled={busy}>Add</button>
        </form>
      </Card>
      <Card title={`${list.length} holidays`} flush className="mt-4">
        <ul className="divide-y divide-line">
          {list.map(h => {
            const on = isOn(h), past = h.date.slice(0, 10) < today, d = h.date.slice(0, 10);
            return (
              <li key={d} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 ${on && !past ? '' : 'opacity-60'}`}>
                {edit?.date === d ? (
                  <form className="flex flex-1 gap-2" onSubmit={async e => { e.preventDefault(); if (await act({ action: 'holiday.save', date: d, name: edit.name }, 'Holiday renamed')) setEdit(null); }}>
                    <input className={input} autoFocus maxLength={100} aria-label="Holiday name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
                    <button className={btnPrimary} disabled={busy}>Save</button><button type="button" className={btn} onClick={() => setEdit(null)}>Cancel</button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">{h.name}{!on && <Badge value="off" />}{past && <span className="text-xs font-normal text-mute">past</span>}</div>
                    <div className="text-xs tabular-nums text-mute">{day(d)}</div>
                  </div>
                )}
                {edit?.date !== d && <span className="flex basis-full gap-1 sm:basis-auto">
                  <button className={btn} disabled={busy} onClick={() => setEdit({ date: d, name: h.name })}>Rename</button>
                  <button className={btn} disabled={busy} onClick={async () => {
                    if (on && !(await ask(`Switch off ${h.name} (${d})? It becomes a working day: reminders go out as usual.`))) return;
                    void act({ action: 'holiday.active', date: d, active: !on }, `${h.name} switched ${on ? 'off' : 'on'}`);
                  }}>{on ? 'Switch off' : 'Switch on'}</button>
                </span>}
              </li>
            );
          })}
        </ul>
        {!list.length && <p className="px-5 pb-5 text-sm text-mute">No holidays yet.</p>}
      </Card>
    </>
  );
}
