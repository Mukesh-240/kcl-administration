'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, CheckCircle, Clock, HourglassMedium, Moon, Sun, SunHorizon, XCircle, type Icon } from '@phosphor-icons/react';
import { DailyBars, Donut, OnTimeTrend, Sparkline, SplitBar, type Part } from '@/components/charts.tsx';
import { useData } from '@/components/live.tsx';
import { Avatar, Badge, Card, Leaderboard, MetricTile, PageTitle, Segmented } from '@/components/ui.tsx';
import { dailyLog, dayCounts, LATE, NOT_SUBMITTED, ON_TIME, PENDING, rankings, setting, topBottom, trend, upcoming, type LogRow, type Upcoming } from '@/lib/metrics.ts';
import { addDays } from '@/lib/time.ts';

const C = { good: 'var(--color-good)', warn: 'var(--color-warn)', bad: 'var(--color-bad)', info: 'var(--color-info)' };
const tasks = (r: LogRow) => (r.tasks_done || r.tasks_total ? `${r.tasks_done || '–'}/${r.tasks_total || '–'}` : '–');
const mins = (m: number) => { const a = Math.abs(m); return a >= 60 ? `${Math.floor(a / 60)}h ${a % 60}m` : `${a}m`; };
const shiftIcon = (s: string): Icon => (/morn/i.test(s) ? Sun : /after|even/i.test(s) ? SunHorizon : /night/i.test(s) ? Moon : Clock);

function statusParts(rows: LogRow[]): Part[] {
  const n = (s: string) => rows.filter(r => r.status === s).length;
  return [
    { label: 'on time', value: n(ON_TIME), color: C.good }, { label: 'late', value: n(LATE), color: C.warn },
    { label: 'not submitted', value: n(NOT_SUBMITTED), color: C.bad }, { label: 'pending', value: n(PENDING), color: C.info },
  ];
}

function Who({ id, name, size = 26 }: { id: string; name: string; size?: number }) {
  return (
    <Link href={`/employees/${encodeURIComponent(id)}`} className="flex min-w-0 items-center gap-2.5 font-medium text-ink hover:text-accent">
      <Avatar name={name || id} size={size} /><span className="truncate">{name || id}</span>
    </Link>
  );
}

/** Today's people: a table on desktop, stacked rows on phones. */
function TodayTable({ rows, deadlines }: { rows: LogRow[]; deadlines: Map<string, string> }) {
  if (!rows.length) return <p className="px-5 pb-5 text-sm text-mute">No active employees today.</p>;
  return (
    <>
      <ul className="divide-y divide-line sm:hidden">
        {rows.map((r, i) => (
          <li key={`${i}-${r.employee_id}`} className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0"><Who id={r.employee_id} name={r.name} /><div className="ml-[36px] text-xs text-mute">{deadlines.get(r.employee_id) || '–'} · {tasks(r)} tasks</div></div>
            <Badge value={r.status} />
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-mute">
            <tr>{['Employee', 'Shift', 'Status', 'Deadline', 'Tasks'].map(h => <th key={h} className={`border-b border-line px-5 py-2 font-medium ${h === 'Tasks' ? 'text-right' : ''}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r, i) => (
              <tr key={`${i}-${r.employee_id}`} className="transition-colors hover:bg-card2">
                <td className="px-5 py-2.5"><Who id={r.employee_id} name={r.name} /></td>
                <td className="px-5 py-2.5 text-mute">{r.shift || '–'}</td>
                <td className="px-5 py-2.5"><Badge value={r.status} /></td>
                <td className="px-5 py-2.5 tabular-nums text-mute">{deadlines.get(r.employee_id) || '–'}</td>
                <td className="px-5 py-2.5 text-right tabular-nums">{tasks(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Glance({ rows, done, total }: { rows: LogRow[]; done: number; total: number }) {
  const parts = statusParts(rows), people = rows.length;
  const pct = total ? Math.round((done / total) * 100) : null;
  return (
    <>
      <div className="flex flex-col items-center gap-6 sm:flex-row lg:flex-col xl:flex-row">
        <Donut size={148} parts={parts} center={people ? `${parts[0].value}/${people}` : '–'} sub="on time" />
        <ul className="w-full flex-1 space-y-2.5">
          {parts.map(p => (
            <li key={p.label} className="flex items-center gap-2 text-sm">
              <i className="h-2 w-2 rounded-full" style={{ background: p.color }} />
              <span className="flex-1 whitespace-nowrap text-mute first-letter:uppercase">{p.label}</span>
              <span className="font-medium tabular-nums">{p.value}</span>
              <span className="w-10 text-right text-xs tabular-nums text-mute">{people ? `${Math.round((p.value / people) * 100)}%` : ''}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <div className="flex items-baseline justify-between text-sm"><span className="text-mute">Tasks completed</span><span className="tabular-nums"><b className="font-semibold">{pct === null ? '–' : `${pct}%`}</b> <span className="text-xs text-mute">{done} of {total}</span></span></div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-hover"><div className="h-full origin-left animate-grow-x rounded-full bg-accent" style={{ width: `${pct ?? 0}%` }} /></div>
      </div>
    </>
  );
}

function ByShift({ rows }: { rows: LogRow[] }) {
  const shifts = [...new Set(rows.map(r => r.shift || 'No shift'))].sort();
  if (!shifts.length) return <p className="text-sm text-mute">No shifts today.</p>;
  return (
    <ul className="space-y-5">
      {shifts.map(s => {
        const rs = rows.filter(r => (r.shift || 'No shift') === s), I = shiftIcon(s);
        const done = rs.reduce((a, r) => a + (Number(r.tasks_done) || 0), 0), total = rs.reduce((a, r) => a + (Number(r.tasks_total) || 0), 0);
        const submitted = rs.filter(r => r.status === ON_TIME || r.status === LATE).length;
        return (
          <li key={s}>
            <div className="mb-2 flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-hover text-ink"><I size={18} weight="duotone" aria-hidden /></span>
              <div className="min-w-0 flex-1"><div className="text-sm font-medium">{s}</div><div className="text-xs text-mute">{submitted} of {rs.length} submitted</div></div>
              <div className="text-right"><div className="text-sm font-semibold tabular-nums">{total ? `${Math.round((done / total) * 100)}%` : '–'}</div><div className="text-[11px] text-mute">tasks</div></div>
            </div>
            <SplitBar parts={statusParts(rs)} />
          </li>
        );
      })}
    </ul>
  );
}

function ComingUp({ list }: { list: Upcoming[] }) {
  if (!list.length) return (
    <div className="flex flex-col items-center gap-2 py-6 text-center"><CheckCircle size={32} weight="duotone" className="text-good" aria-hidden /><p className="text-sm text-mute">Everyone has submitted today.</p></div>
  );
  return (
    <ul className="-my-1 divide-y divide-line">
      {list.slice(0, 6).map(u => {
        const m = u.minutesLeft, tone = m === null ? '#a1a1aa' : m < 0 ? C.bad : m <= 30 ? C.warn : C.info;
        return (
          <li key={u.employee.employee_id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1"><Who id={u.employee.employee_id} name={u.employee.name} size={28} /><div className="ml-[38px] text-xs text-mute">{u.employee.shift || '–'} · due {u.deadline || '–'}</div></div>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-2 py-0.5 text-xs font-medium tabular-nums">
              <i className="h-1.5 w-1.5 rounded-full" style={{ background: tone }} />{m === null ? 'no deadline' : m < 0 ? `${mins(m)} over` : `in ${mins(m)}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const more = (href: string, label: string) => (
  <Link href={href} className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline">{label}<ArrowRight size={14} weight="bold" aria-hidden /></Link>
);

export default function Overview() {
  const { data, fetchedAt } = useData();
  const [period, setPeriod] = useState<7 | 30>(30);
  const today = fetchedAt.slice(0, 10), hour = Number(fetchedAt.slice(11, 13));
  const t = dayCounts(today, data.Employees, data.Submissions, fetchedAt);
  const days = trend(data.Employees, data.Submissions, fetchedAt);
  const spark = days.slice(-14);
  const { top, bottom } = topBottom(rankings(data.Employees, data.Submissions, addDays(today, 1 - period), today));
  const form = setting(data, 'form_open').toLowerCase();
  const rows = dailyLog(data, today, today, fetchedAt);
  const next = upcoming(data.Employees, data.Submissions, fetchedAt);
  const deadlines = new Map(data.Employees.map(e => [e.employee_id, e.deadline]));
  const scored = t.onTime + t.late + t.notSubmitted;
  const share = (n: number) => (scored ? `${Math.round((n / scored) * 100)}% of scored` : 'Nothing scored yet');
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const due = next.find(u => u.minutesLeft !== null && u.minutesLeft >= 0);

  return (
    <>
      <PageTitle crumb="KCL Management / Dashboard"
        sub={`${greet} · ${new Date(today + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} · IST`}
        right={<span className="flex items-center gap-2 text-[13px] text-mute">Google Form <Badge value={form ? (form === 'yes' ? 'Open' : 'Closed') : 'Not set'} /></span>}>
        Overview
      </PageTitle>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="stagger grid grid-cols-2 gap-3 sm:gap-4 lg:order-2 lg:col-span-8">
          <MetricTile m={{ label: 'On time', value: t.onTime, tone: C.good, icon: <CheckCircle size={18} weight="duotone" />, hint: share(t.onTime),
            spark: <Sparkline values={spark.map(d => d.onTime)} color={C.good} label="On time, last 14 days" /> }} />
          <MetricTile m={{ label: 'Late', value: t.late, tone: C.warn, icon: <Clock size={18} weight="duotone" />, hint: share(t.late),
            spark: <Sparkline values={spark.map(d => d.late)} color={C.warn} label="Late, last 14 days" /> }} />
          <MetricTile m={{ label: 'Not submitted', value: t.notSubmitted, tone: C.bad, icon: <XCircle size={18} weight="duotone" />, hint: share(t.notSubmitted),
            spark: <Sparkline values={spark.map(d => d.notSubmitted)} color={C.bad} label="Not submitted, last 14 days" /> }} />
          <MetricTile m={{ label: 'Pending', value: t.pending, tone: C.info, icon: <HourglassMedium size={18} weight="duotone" />,
            hint: due ? `Next: ${due.employee.name} at ${due.deadline}` : 'No deadline coming up' }} />
        </div>
        <Card title="Today at a glance" right={<span className="text-[13px] text-mute">{rows.length} people</span>} className="lg:order-1 lg:col-span-4">
          <Glance rows={rows} done={t.tasksDone} total={t.tasksTotal} />
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <Card title="On-time rate" right={<span className="text-[13px] text-mute">Last 30 days</span>} className="lg:col-span-8"><OnTimeTrend days={days} /></Card>
        <Card title="By shift" right={<span className="text-[13px] text-mute">Today</span>} className="lg:col-span-4"><ByShift rows={rows} /></Card>
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <Card flush title="Today's status" right={more('/log', 'Full log')} className="lg:col-span-8">
          <TodayTable rows={rows} deadlines={deadlines} />
        </Card>
        <Card title="Coming up" right={more('/upcoming', 'All')} className="lg:col-span-4"><ComingUp list={next} /></Card>
      </div>

      <Card title="Submissions by day" right={<span className="text-[13px] text-mute">Last 30 days</span>} className="mt-4"><DailyBars days={days} /></Card>

      <Card className="mt-4" title="Performance ranking" right={
        <Segmented value={period} onChange={setPeriod} options={[{ v: 7, label: '7 days' }, { v: 30, label: '30 days' }]} />}>
        <Leaderboard top={top} bottom={bottom} />
        <p className="mt-4 text-xs text-mute">Score = (on time × 100 + late × 50) ÷ days with a status. Ties go to higher task completion. Only active people with data in the period are ranked.</p>
      </Card>
    </>
  );
}
