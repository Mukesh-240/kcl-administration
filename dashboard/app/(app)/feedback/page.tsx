'use client';
import Link from 'next/link';
import { ChatText, Star, Users } from '@phosphor-icons/react';
import { RatingTrend } from '@/components/charts.tsx';
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { Card, MetricTile, PageTitle } from '@/components/ui.tsx';
import { feedbackStats, key } from '@/lib/metrics.ts';
import type { Row } from '@/lib/schema.ts';
import { addDays } from '@/lib/time.ts';

function Stars({ value }: { value: string }) {
  const n = Number(value);
  if (!(n >= 1 && n <= 5)) return <span className="text-mute">–</span>;
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} out of 5`}>
      {[1, 2, 3, 4, 5].map(i => <Star key={i} size={14} weight={i <= n ? 'fill' : 'regular'} className={i <= n ? 'text-warn' : 'text-line'} aria-hidden />)}
    </span>
  );
}

export default function Feedback() {
  const { data, user, fetchedAt } = useData();
  // The server sends managers no Feedback rows at all; this message just explains the empty page.
  if (user.role === 'manager') return <p className="text-sm text-mute">Feedback is visible to the owner and MD only.</p>;

  const today = fetchedAt.slice(0, 10);
  const f = feedbackStats(data.Feedback, today, 30);
  const from = addDays(today, -29);
  const recent = data.Feedback.filter(r => (r.date ?? '') >= from);
  const names = new Map(data.Employees.map(e => [key(e.employee_id), e.name]));
  const rows = data.Feedback
    .map((r): Row => ({ ...r, name: names.get(key(r.employee_id)) || r.employee_id }))
    .sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  const maxDist = Math.max(1, ...f.dist);
  const reviews = data.Review
    .map((r): Row => ({ ...r, date: (r.Timestamp ?? '').slice(0, 10) }))
    .sort((a, b) => (b.Timestamp ?? '').localeCompare(a.Timestamp ?? ''));
  const reviewRated = reviews.map(r => Number(r.Rating)).filter(n => Number.isInteger(n) && n >= 1 && n <= 5);
  const reviewAvg = reviewRated.length ? reviewRated.reduce((a, b) => a + b, 0) / reviewRated.length : null;

  return (
    <>
      <PageTitle sub="From the separate feedback sheet: the optional employee form and the management review form. Owner and MD only.">Feedback</PageTitle>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <MetricTile m={{ label: 'Average rating · 30 days', value: f.avg, format: n => n.toFixed(1), suffix: ' / 5', tone: 'var(--color-warn)',
          icon: <Star size={18} weight="duotone" />, hint: f.avg === null ? 'No ratings yet' : `From ${f.rated} ratings` }} />
        <MetricTile m={{ label: 'People who gave feedback', value: new Set(recent.map(r => key(r.employee_id))).size, tone: 'var(--color-accent)',
          icon: <Users size={18} weight="duotone" />, hint: 'Last 30 days' }} />
        <MetricTile m={{ label: 'Suggestions', value: recent.filter(r => (r.suggestion ?? '').trim()).length, tone: 'var(--color-good)',
          icon: <ChatText size={18} weight="duotone" />, hint: 'Last 30 days' }} />
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <Card title="Rating trend" right={<span className="text-[13px] text-mute">Daily average · last 30 days</span>} className="lg:col-span-8">
          <RatingTrend days={f.byDay} />
        </Card>
        <Card title="Distribution" right={<span className="text-[13px] text-mute">Last 30 days</span>} className="lg:col-span-4">
          <ul className="space-y-3">
            {[5, 4, 3, 2, 1].map(k => (
              <li key={k} className="flex items-center gap-3 text-sm">
                <span className="flex w-8 items-center gap-1 tabular-nums">{k}<Star size={12} weight="fill" className="text-warn" aria-hidden /></span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-hover">
                  <div className="h-full origin-left animate-grow-x rounded-full bg-accent" style={{ width: `${(f.dist[k - 1] / maxDist) * 100}%` }} />
                </div>
                <span className="w-8 text-right tabular-nums text-mute">{f.dist[k - 1]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <h2 className="mb-3 mt-6 text-[15px] font-semibold">Employee feedback</h2>
      <DataTable name="feedback" rows={rows} cols={[
        { key: 'date', label: 'Date' },
        { key: 'name', label: 'Employee', filter: true, render: r => <Link className="font-medium text-accent hover:underline" href={`/employees/${encodeURIComponent(r.employee_id)}`}>{r.name}</Link> },
        { key: 'rating', label: 'Rating', filter: true, render: r => <Stars value={r.rating ?? ''} /> },
        { key: 'suggestion', label: 'Suggestion' },
      ]} />

      <h2 className="mb-3 mt-6 text-[15px] font-semibold">Management reviews of the system{reviewAvg !== null && <span className="ml-2 font-normal text-mute">average {reviewAvg.toFixed(1)} / 5 from {reviewRated.length}</span>}</h2>
      <DataTable name="kcl-review" rows={reviews} cols={[
        { key: 'date', label: 'Date' },
        { key: 'Name', label: 'Name', filter: true },
        { key: 'Role', label: 'Role', filter: true },
        { key: 'Rating', label: 'Rating', filter: true, render: r => <Stars value={r.Rating ?? ''} /> },
        { key: 'What works', label: 'What works' },
        { key: 'What to change', label: 'What to change' },
        { key: 'Missing feature', label: 'Missing feature' },
      ]} />
    </>
  );
}
