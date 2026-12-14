'use client';
import Link from 'next/link';
import { useData } from '@/components/live.tsx';
import { Avatar, PageTitle } from '@/components/ui.tsx';
import { setting, upcoming } from '@/lib/metrics.ts';

const fmt = (m: number) => `${Math.floor(Math.abs(m) / 60) ? `${Math.floor(Math.abs(m) / 60)} h ` : ''}${Math.abs(m) % 60} min`;

export default function Upcoming() {
  const { data, fetchedAt } = useData();
  const list = upcoming(data.Employees, data.Submissions, fetchedAt);
  const closed = setting(data, 'form_open').toLowerCase() === 'no';

  return (
    <>
      <PageTitle sub={`Each person's current or next shift with no submission yet. Shifts are dated by the day they start. Now ${fetchedAt.slice(0, 16)} IST.`}>Upcoming</PageTitle>
      {closed && <p className="mb-3 rounded-md border-l-4 border-warn bg-[#fff7d6] px-3 py-2 text-sm text-[#533f04]">The Google Form is closed: no reminders are being sent.</p>}
      {!list.length && <p className="glass rounded-md px-3 py-10 text-center text-sm text-mute">Everyone has submitted for their current shift.</p>}
      <ul className="glass divide-y divide-line overflow-hidden rounded-md">
        {list.map(({ employee: e, date, deadline, minutesLeft }) => (
          <li key={e.employee_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm transition-colors hover:bg-hover">
            <Avatar name={e.name || e.employee_id} /><Link href={`/employees/${encodeURIComponent(e.employee_id)}`} className="font-medium text-accent hover:underline">{e.name || e.employee_id}</Link>
            <span className="text-mute">{e.shift} shift of {date}</span>
            <span className="text-mute">{e.phone}</span>
            <span className="ml-auto tabular-nums">
              {deadline ? `Ends ${deadline}` : 'No deadline set'}
              {minutesLeft !== null && (
                <span className="ml-2 inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs font-medium">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: minutesLeft < 0 ? 'var(--color-bad)' : minutesLeft <= 30 ? 'var(--color-warn)' : 'var(--color-info)' }} aria-hidden />
                  {minutesLeft < 0 ? `ended ${fmt(minutesLeft)} ago` : `in ${fmt(minutesLeft)}`}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
