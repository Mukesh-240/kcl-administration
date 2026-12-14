'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { Avatar, Badge, Card, KpiStrip, PageTitle } from '@/components/ui.tsx';
import { dailyLog, key, LATE, NOT_SUBMITTED, ON_TIME } from '@/lib/metrics.ts';
import { addDays } from '@/lib/time.ts';
import { LOG_COLS } from '../../log/page.tsx';

export default function EmployeeHistory() {
  const { id } = useParams<{ id: string }>();
  const { data, fetchedAt } = useData();
  const today = fetchedAt.slice(0, 10);
  const empId = decodeURIComponent(id);
  const e = data.Employees.find(x => key(x.employee_id) === key(empId));
  if (!e) return <p className="text-sm text-mute">No employee {empId} (or not one of yours). <Link className="underline" href="/employees">Back</Link></p>;

  const history = dailyLog(data, '0000-01-01', today, fetchedAt).filter(r => key(r.employee_id) === key(empId));
  const last30 = history.filter(r => r.date >= addDays(today, -29));
  const count = (s: string) => last30.filter(r => r.status === s).length;
  const work = data.OtherWork.filter(w => key(w.employee_id) === key(empId)).sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  const msgs = data.Messages.filter(m => key(m.employee_id) === key(empId)).sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));

  return (
    <>
      <PageTitle crumb={<><Link className="hover:text-accent hover:underline" href="/employees">People</Link> / {e.employee_id}</>}><span className="flex items-center gap-3"><Avatar name={e.name || e.employee_id} size={36} />{e.name || e.employee_id}</span></PageTitle>
      <Card title="Details">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
          {[['ID', e.employee_id], ['WhatsApp', e.phone], ['Role', e.designation], ['Department', e.department],
            ['Shift', `${e.shift || '–'} (${e.shift_type || 'General'})`], ['Deadline', e.deadline], ['Tasks', e.tasks_total],
            ['Manager', e.manager_id], ['Weekly off', e.weekly_off], ['Reminders', e.untracked ? `off: ${e.untracked}` : 'on']].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-mute">{k}</dt><dd className="font-medium">{v || '–'}</dd></div>
          ))}
          <div><dt className="text-xs text-mute">Active</dt><dd><Badge value={e.active} /></dd></div>
        </dl>
      </Card>
      <div className="my-4">
        <KpiStrip items={[
          { label: 'On time (30 d)', value: count(ON_TIME), tone: 'var(--color-good)' },
          { label: 'Late (30 d)', value: count(LATE), tone: 'var(--color-warn)' },
          { label: 'Not submitted (30 d)', value: count(NOT_SUBMITTED), tone: 'var(--color-bad)' },
        ]} />
      </div>
      <h2 className="mb-2 text-base font-semibold">Full history</h2>
      <DataTable name={`history-${e.employee_id}`} rows={history} cols={LOG_COLS.filter(c => c.key !== 'name')} />
      <h2 className="mb-2 mt-6 text-base font-semibold">Other work <span className="text-sm font-normal text-mute">({work.length})</span></h2>
      <DataTable name={`other-work-${e.employee_id}`} rows={work} cols={[
        { key: 'date', label: 'Date' }, { key: 'work', label: 'Work' },
      ]} />
      <h2 className="mb-2 mt-6 text-base font-semibold">Messages</h2>
      <DataTable name={`messages-${e.employee_id}`} rows={msgs} cols={[
        { key: 'timestamp', label: 'Time' }, { key: 'type', label: 'Type', filter: true }, { key: 'message', label: 'Message' },
        { key: 'delivery_status', label: 'Delivery', filter: true, render: r => <Badge value={r.delivery_status ?? ''} /> },
      ]} />
    </>
  );
}
