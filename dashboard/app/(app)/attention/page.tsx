'use client';
// Needs attention: what stops someone being reminded, scored or summarised. View only; "Fix" opens the right Admin Panel
// page (owner) or the person's profile (MD).
import Link from 'next/link';
import { useMemo } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { Card, PageTitle, btn } from '@/components/ui.tsx';
import { needsAttention, type Issue } from '@/lib/attention.ts';
import { todayIST } from '@/lib/time.ts';

const FIX: Record<Issue['fix'], (id: string) => string> = {
  person: id => `/admin/people?edit=${encodeURIComponent(id)}`, roles: () => '/admin/people#roles', checklists: () => '/admin/checklists',
  managers: () => '/admin/managers', messages: () => '/admin/send-log', sheet: () => '/admin/people',
};

export default function Attention() {
  const { data, user } = useData();
  const issues = useMemo(() => needsAttention(data, todayIST()), [data]);
  if (user.role === 'manager') return <p className="text-sm text-mute">Only the owner and MD see this page.</p>;
  const owner = user.role === 'owner';
  const rows = issues.map((i, n) => ({ ...i, _n: String(n) }));
  return (
    <>
      <PageTitle>Needs attention</PageTitle>
      <Card title={issues.length ? `${issues.length} to fix` : 'Nothing to fix'}>
        <DataTable name="attention" rows={rows} cols={[
          { key: 'area', label: 'Area', filter: true },
          { key: 'id', label: 'Who' },
          { key: 'problem', label: 'Problem' },
          { key: 'fix', label: 'Fix', render: r => owner
            ? <Link className={btn} href={FIX[r.fix as Issue['fix']](r.id)}>Fix</Link>
            : r.fix === 'person' ? <Link className="text-accent underline" href={`/employees/${encodeURIComponent(r.id)}`}>Open</Link> : <span className="text-mute">owner</span> },
        ]} />
      </Card>
    </>
  );
}
