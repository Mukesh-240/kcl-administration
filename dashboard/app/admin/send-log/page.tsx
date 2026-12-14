'use client';
// Admin Panel → Send log: every message (Messages tab) with Meta's delivery status from the webhook (sent, delivered,
// read, failed), the reason in plain words, and Retry for failed ones. A retry is a new row; the failed one stays.
import { useMemo } from 'react';
import { finalStatus, useStatuses, useWaAct } from '@/components/admin/wa.ts';
import { DataTable } from '@/components/DataTable.tsx';
import { useData, useLive } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn } from '@/components/ui.tsx';
import { key } from '@/lib/metrics.ts';
import type { Row } from '@/lib/schema.ts';
import { addDays } from '@/lib/time.ts';
import { ask } from '@/components/dialog.tsx';

export default function SendLog() {
  const { data, fetchedAt } = useData();
  const { refresh } = useLive();
  const st = useStatuses();
  const { busy, msg, act } = useWaAct(() => { void refresh(); st.reload(); });
  const names = useMemo(() => new Map(data.Employees.map(e => [key(e.employee_id), e.name])), [data.Employees]);
  const byId = useMemo(() => new Map((st.data?.statuses ?? []).map(s => [s.wamid, s])), [st.data]);
  const rows = useMemo(() => data.Messages.map(m => {
    const f = finalStatus(m, m.wamid ? byId.get(m.wamid) : undefined);
    return { ...m, who: m.employee_id.startsWith('M:') ? m.employee_id.slice(2) : names.get(key(m.employee_id)) || m.employee_id || '(test)', ...f } as Row;
  }).sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? '')), [data.Messages, byId, names]);
  const week = addDays(fetchedAt.slice(0, 10), -6);
  const recent = rows.filter(r => (r.timestamp ?? '') >= week);
  const count = (s: string) => recent.filter(r => r.status === s).length;

  return (
    <>
      <PageTitle sub="Every WhatsApp message, with what Meta reported back. Delivery updates need the webhook (WhatsApp page).">Send log</PageTitle>
      <Notice msg={msg} />
      {st.err && <Notice msg={{ ok: false, text: `Delivery statuses not loaded: ${st.err}` }} />}
      <Card title="Last 7 days">
        <div className="flex flex-wrap gap-2">
          {['sent', 'delivered', 'read', 'failed', 'dry run', 'paused', 'no number'].map(s => (
            <span key={s} className="inline-flex items-center gap-2 rounded-md bg-card2 px-3 py-2 text-sm ring-1 ring-line">
              <Badge value={s} /><b className="tabular-nums">{count(s)}</b></span>
          ))}
        </div>
      </Card>
      <div className="mt-4">
        <DataTable name="send-log" rows={rows} cols={[
          { key: 'timestamp', label: 'Time', render: r => <span className="whitespace-nowrap tabular-nums">{(r.timestamp ?? '').slice(0, 16)}</span> },
          { key: 'who', label: 'To', render: r => <span>{r.who}<span className="block text-xs text-mute">{r.to}</span></span> },
          { key: 'type', label: 'Type', filter: true },
          { key: 'template', label: 'Template', filter: true },
          { key: 'status', label: 'Status', filter: true, render: r => <Badge value={r.status} /> },
          { key: 'reason', label: 'Reason', render: r => <span className={`block max-w-sm text-xs ${r.status === 'failed' ? 'text-bad' : 'text-mute'}`}>{r.reason}</span> },
          { key: '_retry', label: '', render: r => r.status === 'failed' && r.to && r.template
            ? <button className={btn} disabled={busy} onClick={async () => {
                if ((await ask(`Send "${r.template}" to ${r.to} again?`))) void act({ action: 'wa.retry', row: r._row }, x => `Retried: ${String(x.status)}`);
              }}>Retry</button> : null },
        ]} />
      </div>
    </>
  );
}
