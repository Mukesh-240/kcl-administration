'use client';
// Admin Panel → Excel: "Download all data", and "Add employees" (template, then upload → preview → Confirm).
// The file is read in the browser; the server checks every row, and checks again on Confirm before writing anything.
import { useState } from 'react';
import { DataTable } from '@/components/DataTable.tsx';
import { DownloadAll } from '@/components/DownloadAll.tsx';
import { postJSON, useLive } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnPrimary } from '@/components/ui.tsx';
import { errorSheet, rowsFromSheet, TEMPLATE_SHEET, type Checked, type Upload } from '@/lib/peopleImport.ts';
import { todayIST } from '@/lib/time.ts';
import { readSheet, toWorkbook } from '@/lib/xlsx.ts';

type Preview = { rows: Checked[]; counts: Record<Checked['status'], number>; token: string };
const MAX_BYTES = 5 * 1024 * 1024;

export default function Excel() {
  return (
    <>
      <PageTitle sub="Download everything in one file, or add and update employees from Excel.">Excel</PageTitle>
      <DownloadAll />
      <AddEmployees />
    </>
  );
}

function AddEmployees() {
  const { refresh } = useLive();
  const [file, setFile] = useState<{ name: string; rows: Upload[] } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function pick(f: File | undefined) {
    setPreview(null); setFile(null); setMsg(null);
    if (!f) return;
    setBusy(true);
    try {
      if (f.size > MAX_BYTES) throw new Error('The file is over 5 MB. Upload only the Employees tab.');
      const rows = rowsFromSheet(readSheet(new Uint8Array(await f.arrayBuffer()), TEMPLATE_SHEET));
      const p = (await postJSON('/api/admin/people-import', { rows })) as unknown as Preview;
      setFile({ name: f.name, rows }); setPreview(p);
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not read the file' }); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!file || !preview) return;
    setBusy(true); setMsg(null);
    try {
      await postJSON('/api/admin/people-import', { rows: file.rows, confirm: true, expect: preview.token });
      await refresh();
      setMsg({ ok: true, text: `Saved: ${preview.counts.new} added, ${preview.counts.changed} updated. Person tabs and forms follow within 5 minutes.` });
      setPreview(null); setFile(null);
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Save failed' }); }
    finally { setBusy(false); }
  }

  async function downloadErrors() {
    if (!file || !preview) return;
    const { default: writeXlsxFile } = await import('write-excel-file/browser');
    const { sheets, options } = toWorkbook([errorSheet(file.rows, preview.rows)]);
    const write = writeXlsxFile as unknown as (s: unknown, o: unknown) => { toFile(n: string): Promise<void> };
    await write(sheets, options).toFile(`employee-errors-${todayIST()}.xlsx`);
  }

  const c = preview?.counts;
  const toSave = c ? c.new + c.changed : 0;
  const shown = preview?.rows.filter(r => r.status !== 'same') ?? [];
  return (
    <Card title="Add employees">
      <div className="space-y-4 px-5 pb-5 text-sm">
        <ol className="grid gap-3 sm:grid-cols-2">
          <li className="rounded-md border border-line p-3">
            <p className="font-medium">1. Download the template</p>
            <p className="mb-2 text-mute">Dropdowns hold the current roles, shifts and managers. The Instructions tab has an example row.</p>
            <a className={btn} href="/api/admin/people-import" download>Download template</a>
          </li>
          <li className="rounded-md border border-line p-3">
            <p className="font-medium">2. Upload the filled file</p>
            <p className="mb-2 text-mute">Every row is checked first. Nothing is saved until you press Confirm.</p>
            <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy}
              aria-label="Upload filled template" className="block w-full text-sm file:mr-3 file:h-8 file:rounded-md file:border file:border-line file:bg-card file:px-3"
              onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          </li>
        </ol>
        <Notice msg={msg} />
        {busy && <p className="text-mute">Checking…</p>}
        {preview && c && (
          <div className="space-y-3">
            <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{file?.name}:</span>
              <Badge value={`${c.new} new`} /><Badge value={`${c.changed} changed`} /><Badge value={`${c.error} with errors`} />
              <span className="text-mute">{c.same} unchanged</span></p>
            {!shown.length ? <p className="rounded-md border border-line px-3 py-6 text-center text-mute">Every row is already saved exactly like this. Nothing to do.</p>
            : <DataTable name="upload-check" rows={shown.map(r => ({ ...r, row: String(r.line),
              detail: r.status === 'error' ? r.errors.join('; ') : r.status === 'new' ? 'Will be added' : r.changes.map(x => `${x.field}: ${x.old || '–'} → ${x.new}`).join('; ') }))}
              cols={[
                { key: 'employee_id', label: 'ID', render: r => <span>{r.employee_id || '–'}<span className="block text-xs text-mute">{r.name}</span></span> },
                { key: 'row', label: 'Excel row' },
                { key: 'status', label: 'Result', filter: true, render: r => <Badge value={r.status === 'error' ? 'error' : r.status} /> },
                { key: 'detail', label: 'What happens', render: r => <span className={r.status === 'error' ? 'text-bad' : ''}>{r.detail}</span> },
              ]} />}
            <div className="flex flex-wrap items-center gap-2">
              <button className={btnPrimary} disabled={busy || !toSave} onClick={() => void confirm()}>
                Confirm: save {c.new} new and {c.changed} changed</button>
              {c.error > 0 && <button className={btn} onClick={() => void downloadErrors()}>Download error rows ({c.error})</button>}
              <button className={btn} disabled={busy} onClick={() => { setPreview(null); setFile(null); }}>Cancel</button>
              {c.error > 0 && <span className="text-xs text-mute">Rows with errors are not saved. Fix them in the error file and upload it.</span>}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
