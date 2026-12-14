'use client';
import { useState } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { DownloadAll } from '@/components/DownloadAll.tsx';
import { useData } from '@/components/live.tsx';
import { PageTitle, btn, btnOn } from '@/components/ui.tsx';
import { TABS, TAB_NAMES, type TabName } from '@/lib/schema.ts';

export default function AllData() {
  const { data, user } = useData();
  const [tab, setTab] = useState<TabName>('People');
  if (user.role === 'manager') return <p className="text-sm text-mute">Only the owner and MD can see all data.</p>;

  const rows = data[tab];
  const extra = [...new Set(rows.flatMap(Object.keys))].filter(k => k !== '_row' && !(TABS[tab] as readonly string[]).includes(k));
  const cols = [...TABS[tab], ...extra].map(k => ({ key: k, label: k }));
  return (
    <>
      <PageTitle sub="Every tab, exactly as stored in the sheet">All data</PageTitle>
      <DownloadAll />
      <div className="mb-3 flex flex-wrap gap-2">
        {TAB_NAMES.map(t => (
          <button key={t} onClick={() => setTab(t)} className={tab === t ? btnOn : btn}>
            {t} <span className="opacity-60">({data[t].length})</span>
          </button>
        ))}
      </div>
      <DataTable key={tab} name={tab} rows={rows} cols={cols} />
    </>
  );
}
