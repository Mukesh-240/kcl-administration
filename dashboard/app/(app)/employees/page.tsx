'use client';
// Dashboard: People, view only. Adding, editing, bulk edits and roles are in the Admin Panel (/admin/people).
import Link from 'next/link';
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { RolesCard } from '@/components/RolesCard.tsx';
import { Badge, PageTitle, btn } from '@/components/ui.tsx';

export default function Employees() {
  const { data, user } = useData();
  return (
    <>
      <PageTitle sub="View only." right={user.role === 'owner' && <Link className={btn} href="/admin/people">Edit in the Admin Panel</Link>}>People</PageTitle>
      <DataTable name="people" rows={data.Employees} cols={[
        { key: 'employee_id', label: 'ID' },
        { key: 'name', label: 'Name', render: r => <Link className="font-medium text-accent hover:underline" href={`/employees/${encodeURIComponent(r.employee_id)}`}>{r.name || r.employee_id}</Link> },
        { key: 'designation', label: 'Role', filter: true },
        { key: 'shift', label: 'Shift', filter: true },
        { key: 'deadline', label: 'Deadline' },
        { key: 'tasks_total', label: 'Tasks' },
        { key: 'manager_id', label: 'Manager', filter: true },
        { key: 'untracked', label: 'Reminders', filter: true, render: r => r.untracked ? <span className="text-mute">off: {r.untracked}</span> : 'on' },
        { key: 'active', label: 'Active', filter: true, render: r => <Badge value={r.active} /> },
      ]} />
      {user.role !== 'manager' && <div className="mt-6"><RolesCard /></div>}
    </>
  );
}
