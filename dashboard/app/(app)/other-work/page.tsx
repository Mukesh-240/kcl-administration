'use client';
import Link from 'next/link';
import { useState } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { PageTitle, input } from '@/components/ui.tsx';
import { key } from '@/lib/metrics.ts';
import type { Row } from '@/lib/schema.ts';
import { addDays } from '@/lib/time.ts';

export default function OtherWork() {
  const { data, fetchedAt } = useData();
  const today = fetchedAt.slice(0, 10);
  const [range, setRange] = useState({ from: addDays(today, -6), to: today });
  const [from, to] = range.from <= range.to ? [range.from, range.to] : [range.to, range.from];
  const names = new Map(data.Employees.map(e => [key(e.employee_id), e.name]));
  // Managers already receive only their team's rows from the server.
  const rows = data.OtherWork
    .filter(r => (r.date ?? '') >= from && (r.date ?? '') <= to)
    .map((r): Row => ({ ...r, name: names.get(key(r.employee_id)) || r.employee_id, time: (r.timestamp ?? '').slice(11, 16) }))
    .sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  const people = new Set(rows.map(r => key(r.employee_id))).size;

  return (
    <>
      <PageTitle sub={`Extra work from the optional employee feedback form, one line per item · ${rows.length} entries from ${people} people`}>Other work</PageTitle>
      <DataTable name="other-work" rows={rows} cols={[
        { key: 'date', label: 'Date' },
        { key: 'name', label: 'Employee', filter: true, render: r => <Link className="font-medium text-accent hover:underline" href={`/employees/${encodeURIComponent(r.employee_id)}`}>{r.name}</Link> },
        { key: 'work', label: 'Work' },
        { key: 'time', label: 'Submitted' },
      ]} toolbar={
        <span className="flex items-center gap-1.5 text-sm text-mute">
          <input type="date" aria-label="From date" value={range.from} max={today} onChange={e => e.target.value && setRange({ ...range, from: e.target.value })} className={`${input} w-auto`} />
          to
          <input type="date" aria-label="To date" value={range.to} max={today} onChange={e => e.target.value && setRange({ ...range, to: e.target.value })} className={`${input} w-auto`} />
        </span>
      } />
    </>
  );
}
