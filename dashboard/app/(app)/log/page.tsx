'use client';
import Link from 'next/link';
import { useState } from 'react';
import { DataTable, type Col } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { Badge, PageTitle, btn, btnOn, input } from '@/components/ui.tsx';
import { dailyLog, type LogRow } from '@/lib/metrics.ts';
import { addDays } from '@/lib/time.ts';

const PRESETS = { today: 'Today', yesterday: 'Yesterday', week: 'Last 7 days', month: 'Last 30 days', custom: 'Custom' } as const;
type Preset = keyof typeof PRESETS;

export const LOG_COLS: Col<LogRow>[] = [
  { key: 'date', label: 'Date' },
  { key: 'name', label: 'Employee', render: r => <Link className="font-medium text-accent hover:underline" href={`/employees/${encodeURIComponent(r.employee_id)}`}>{r.name || r.employee_id}</Link> },
  { key: 'shift', label: 'Shift', filter: true },
  { key: 'status', label: 'Status', filter: true, render: r => <Badge value={r.status} /> },
  { key: 'tasks_done', label: 'Tasks', render: r => (r.tasks_done || r.tasks_total ? `${r.tasks_done || '–'} / ${r.tasks_total || '–'}` : '') },
  // kcl_bot.gs writes "HH:mm"; seed/demo write a full stamp.
  { key: 'submitted_at', label: 'Time', render: r => r.submitted_at.match(/\d{2}:\d{2}/)?.[0] ?? '' },
  { key: 'reason', label: 'Reason' },
  { key: 'source', label: 'Source', filter: true },
];

export default function DailyLog() {
  const { data, fetchedAt } = useData();
  const today = fetchedAt.slice(0, 10);
  const [preset, setPreset] = useState<Preset>('today');
  const [custom, setCustom] = useState({ from: addDays(today, -6), to: today });
  const range = {
    today: [today, today], yesterday: [addDays(today, -1), addDays(today, -1)],
    week: [addDays(today, -6), today], month: [addDays(today, -29), today], custom: [custom.from, custom.to],
  }[preset];

  return (
    <>
      <PageTitle sub={`${range[0]} to ${range[1]}`}>Daily log</PageTitle>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(Object.keys(PRESETS) as Preset[]).map(p => (
          <button key={p} onClick={() => setPreset(p)} className={preset === p ? btnOn : btn}>{PRESETS[p]}</button>
        ))}
        {preset === 'custom' && (
          <span className="flex items-center gap-1 text-sm">
            <input type="date" aria-label="From" className={input} value={custom.from} max={custom.to} onChange={e => setCustom({ ...custom, from: e.target.value })} />
            to
            <input type="date" aria-label="To" className={input} value={custom.to} min={custom.from} onChange={e => setCustom({ ...custom, to: e.target.value })} />
          </span>
        )}
      </div>
      <DataTable name={`daily-log-${range[0]}-to-${range[1]}`} rows={dailyLog(data, range[0], range[1], fetchedAt)} cols={LOG_COLS} />
    </>
  );
}
