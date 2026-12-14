'use client';
// Admin Panel → Records: every Submissions row, searchable and filterable, with "Correct" (status and tasks done) that
// needs a reason. The old values and the reason go to the Audit log; a corrected row is never rescored by the bot.
import { useMemo, useState } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnPrimary, input } from '@/components/ui.tsx';
import { key } from '@/lib/metrics.ts';
import type { Row } from '@/lib/schema.ts';
import { addDays } from '@/lib/time.ts';

export default function Records() {
  const { data, fetchedAt } = useData();
  const { busy, msg, act } = useAct();
  const [from, setFrom] = useState(addDays(fetchedAt.slice(0, 10), -30));
  const [to, setTo] = useState(fetchedAt.slice(0, 10));
  const [fix, setFix] = useState<Row | null>(null);
  const people = useMemo(() => new Map(data.Employees.map(e => [key(e.employee_id), e])), [data.Employees]);
  const why = useMemo(() => { // newest correction reason per record
    const m = new Map<string, string>();
    data['Audit log'].filter(a => a.action === 'record.correct' && a.reason).forEach(a => m.set(a.target, a.reason));
    return m;
  }, [data]);
  const rows = data.Submissions.filter(r => (r.date ?? '').slice(0, 10) >= from && (r.date ?? '').slice(0, 10) <= to).map(r => {
    const e = people.get(key(r.employee_id));
    return { ...r, day: (r.date ?? '').slice(0, 10), name: e?.name ?? '', role: e?.designation ?? '', tasks: `${r.tasks_done || 0} / ${r.tasks_total || '–'}`,
      note: why.get(`${r.employee_id} ${(r.date ?? '').slice(0, 10)}`) ?? '' } as Row;
  }).sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name));

  return (
    <>
      <PageTitle sub="Correct a wrong record with a reason. The old value and the reason are kept in the Audit log.">Records</PageTitle>
      <Notice msg={msg} />
      {fix && <Correct r={fix} busy={busy} onCancel={() => setFix(null)}
        onSave={async b => { if (await act({ action: 'submission.correct', row: fix._row, ...b }, `Corrected ${fix.employee_id} on ${fix.day}`)) setFix(null); }} />}
      <div className="mb-3 flex flex-wrap items-end gap-2 text-sm">
        <label><span className="mb-1 block text-mute">From</span><input className={`${input} max-w-44`} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label><span className="mb-1 block text-mute">To</span><input className={`${input} max-w-44`} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      </div>
      <DataTable name="records" rows={rows} cols={[
        { key: 'day', label: 'Shift date' },
        { key: 'name', label: 'Name', render: r => <span>{r.name || r.employee_id}<span className="block text-xs text-mute">{r.employee_id}</span></span> },
        { key: 'role', label: 'Role', filter: true },
        { key: 'shift', label: 'Shift', filter: true },
        { key: 'status', label: 'Status', filter: true, render: r => <Badge value={r.status} /> },
        { key: 'tasks', label: 'Tasks' },
        { key: 'submitted_at', label: 'Submitted', render: r => <span className="tabular-nums">{(r.submitted_at ?? '').slice(-8, -3) || '–'}</span> },
        { key: 'source', label: 'Source', filter: true, render: r => r.source === 'corrected'
          ? <span><Badge value="corrected" />{r.note && <span className="mt-1 block max-w-56 text-xs text-mute">“{r.note}”</span>}</span> : r.source },
        { key: '_fix', label: '', render: r => <button className={btn} disabled={busy} onClick={() => { setFix(r); window.scrollTo({ top: 0 }); }}>Correct</button> },
      ]} />
    </>
  );
}

function Correct({ r, busy, onSave, onCancel }: { r: Row; busy: boolean; onSave: (b: { status: string; tasks_done: number; reason: string }) => void; onCancel: () => void }) {
  const [f, setF] = useState({ status: r.status, tasks_done: r.tasks_done || '0', reason: '' });
  return (
    <Card title={`Correct ${r.name || r.employee_id}, ${r.day} (${r.shift || 'shift'})`} className="mb-4">
      <form className="grid gap-3 sm:grid-cols-4" onSubmit={e => { e.preventDefault(); onSave({ ...f, tasks_done: Number(f.tasks_done) }); }}>
        <label className="text-sm"><span className="mb-1 block text-mute">Status (was {r.status})</span>
          <select className={input} value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>{['On time', 'Late', 'Not submitted'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="text-sm"><span className="mb-1 block text-mute">Tasks done (was {r.tasks_done || 0} of {r.tasks_total || '?'})</span>
          <input className={input} type="number" min={0} max={Number(r.tasks_total) || undefined} required value={f.tasks_done} onChange={e => setF({ ...f, tasks_done: e.target.value })} /></label>
        <label className="text-sm sm:col-span-2"><span className="mb-1 block text-mute">Reason (required, kept in the Audit log)</span>
          <input className={input} required minLength={5} maxLength={300} placeholder="e.g. Paper sheet handed in at 18:10" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></label>
        <div className="flex gap-2 sm:col-span-4"><button className={btnPrimary} disabled={busy}>Save correction</button><button type="button" className={btn} onClick={onCancel}>Cancel</button>
          <span className="self-center text-xs text-mute">The bot never rescores a corrected record.</span></div>
      </form>
    </Card>
  );
}
