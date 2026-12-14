'use client';
// Audit log: who changed what, when, with the old and the new value. Written by the server on every change; read-only.
import { DataTable } from '@/components/DataTable.tsx';
import { useData } from '@/components/live.tsx';
import { PageTitle } from '@/components/ui.tsx';

export default function Audit() {
  const { data } = useData();
  const rows = [...data['Audit log']].sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  return (
    <>
      <PageTitle sub="Every change made from the dashboard and the Admin Panel. Secrets appear only as their last 4 characters.">Audit log</PageTitle>
      <DataTable name="audit-log" rows={rows} cols={[
        { key: 'timestamp', label: 'Time' }, { key: 'email', label: 'By', filter: true },
        { key: 'action', label: 'Action', filter: true }, { key: 'target', label: 'What' }, { key: 'field', label: 'Field' },
        { key: 'old_value', label: 'Old value' }, { key: 'new_value', label: 'New value' },
      ]} />
    </>
  );
}
