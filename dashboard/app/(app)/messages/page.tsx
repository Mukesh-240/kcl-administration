'use client';
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { Badge, PageTitle } from '@/components/ui.tsx';
import { key } from '@/lib/metrics.ts';
import type { Row } from '@/lib/schema.ts';

export default function Messages() {
  const { data } = useData();
  const names = new Map(data.Employees.map(e => [key(e.employee_id), e.name]));
  const rows = data.Messages.map((m): Row => ({ ...m, name: names.get(key(m.employee_id)) ?? '' }))
    .sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  return (
    <>
      <PageTitle sub="Reminders and follow-ups sent by the bot">Messages</PageTitle>
      <DataTable name="messages" rows={rows} cols={[
        { key: 'timestamp', label: 'Time' },
        { key: 'name', label: 'Employee', filter: true },
        { key: 'type', label: 'Type', filter: true },
        { key: 'message', label: 'Message' },
        { key: 'delivery_status', label: 'Delivery', filter: true, render: r => <Badge value={r.delivery_status ?? ''} /> },
      ]} />
    </>
  );
}
