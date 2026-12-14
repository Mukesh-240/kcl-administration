'use client';
// Admin Panel → Shifts: start, end, deadline (blank = end) and working days. Rename updates every person, task and
// manager summary that names the shift. A shift with active people cannot be switched off. The bot follows in 5 minutes.
import { useState } from 'react';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnOn, btnPrimary, input } from '@/components/ui.tsx';
import { isOn } from '@/lib/checklists.ts';
import { key } from '@/lib/metrics.ts';
import { DAYS, parseDays } from '@/lib/people.ts';
import type { Row } from '@/lib/schema.ts';
import { ask, askText } from '@/components/dialog.tsx';

type Draft = { isNew: boolean; shift: string; start: string; end: string; deadline: string; working_days: string[] };

export default function Shifts() {
  const { data } = useData();
  const { busy, msg, act } = useAct();
  const [edit, setEdit] = useState<Draft | null>(null);
  const count = (s: string) => data.Employees.filter(e => e.active === 'yes' && key(e.shift) === key(s)).length;
  const draft = (s: Row): Draft => ({ isNew: false, shift: s.shift, start: s.start, end: s.end, deadline: s.deadline ?? '', working_days: parseDays(s.working_days ?? '') });
  return (
    <>
      <PageTitle sub="Checklists are due at the shift’s deadline. No reminders on non-working days, weekly offs or holidays."
        right={!edit && <button className={btnPrimary} onClick={() => setEdit({ isNew: true, shift: '', start: '', end: '', deadline: '', working_days: DAYS.slice(1) })}>Add shift</button>}>Shifts</PageTitle>
      <Notice msg={msg} />
      {edit && <ShiftForm d={edit} busy={busy} onCancel={() => setEdit(null)}
        onSave={async d => { if (await act({ action: 'shift.save', ...d }, `${d.isNew ? 'Added' : 'Saved'} shift ${d.shift}. The bot follows it within 5 minutes.`)) setEdit(null); }} />}
      <Card flush>
        <ul className="divide-y divide-line">
          {data.Shifts.filter(s => s.shift).map(s => {
            const on = isOn(s), n = count(s.shift);
            return (
              <li key={s.shift} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 ${on ? '' : 'opacity-60'}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">{s.shift}{!on && <Badge value="off" />}<span className="font-normal tabular-nums text-mute">{s.start}–{s.end}</span></div>
                  <div className="mt-0.5 text-xs text-mute">Deadline {s.deadline || `${s.end} (shift end)`} · {s.working_days || 'every day'} · {n} active {n === 1 ? 'person' : 'people'}</div>
                </div>
                <span className="flex basis-full gap-1 sm:basis-auto">
                  <button className={btn} disabled={busy} onClick={() => setEdit(draft(s))}>Edit</button>
                  {key(s.shift) !== 'general' && <button className={btn} disabled={busy} onClick={async () => {
                    const to = await askText(`New name for shift ${s.shift}`, s.shift);
                    if (!to || to === s.shift) return;
                    const all = data.People.filter(p => key(p.current_shift) === key(s.shift)).length;
                    if ((await ask(`Rename shift ${s.shift} to ${to}? ${all} ${all === 1 ? 'person' : 'people'}, and the tasks and manager summaries that name it, are updated too. Past records keep the old name.`))) {
                      void act({ action: 'shift.rename', shift: s.shift, to }, `Shift ${s.shift} renamed to ${to}`);
                    }
                  }}>Rename</button>}
                  <button className={btn} disabled={busy || (on && n > 0)} title={on && n ? 'Move its people to another shift first' : undefined} onClick={async () => {
                    if (on && !(await ask(`Switch off shift ${s.shift}?`))) return;
                    void act({ action: 'shift.active', shift: s.shift, active: !on }, `Shift ${s.shift} switched ${on ? 'off' : 'on'}`);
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

function ShiftForm({ d: init, busy, onSave, onCancel }: { d: Draft; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const [d, setD] = useState(init);
  const flip = (x: string) => setD({ ...d, working_days: d.working_days.includes(x) ? d.working_days.filter(y => y !== x) : [...d.working_days, x] });
  const time = (k: 'start' | 'end' | 'deadline', label: string, required = true) => (
    <label className="text-sm"><span className="mb-1 block text-mute">{label}</span>
      <input className={input} type="time" required={required} value={d[k]} onChange={e => setD({ ...d, [k]: e.target.value })} /></label>
  );
  return (
    <Card title={d.isNew ? 'Add shift' : `Edit shift ${d.shift}`} className="mb-4">
      <form className="grid gap-3 sm:grid-cols-4" onSubmit={e => { e.preventDefault(); onSave(d); }}>
        <label className="text-sm"><span className="mb-1 block text-mute">Name</span>
          <input className={input} required disabled={!d.isNew} maxLength={40} placeholder="A" value={d.shift} onChange={e => setD({ ...d, shift: e.target.value })} /></label>
        {time('start', 'Starts')}{time('end', 'Ends')}{time('deadline', 'Checklist deadline (blank = end)', false)}
        <div className="flex flex-wrap items-center gap-1.5 text-sm sm:col-span-4" role="group" aria-label="Working days">Works on
          {DAYS.map(x => <button type="button" key={x} aria-pressed={d.working_days.includes(x)} className={d.working_days.includes(x) ? btnOn : btn} onClick={() => flip(x)}>{x}</button>)}</div>
        <div className="flex gap-2 sm:col-span-4"><button className={btnPrimary} disabled={busy}>Save</button><button type="button" className={btn} onClick={onCancel}>Cancel</button>
          <span className="self-center text-xs text-mute">A shift that ends after midnight (e.g. 22:00–06:00) is dated by the day it starts.</span></div>
      </form>
    </Card>
  );
}
