'use client';
// "Download all data": one .xlsx, optional date range (blank = all). Owner and MD; the server checks again.
import { useState } from 'react';
import { Card, btnPrimary, input } from './ui.tsx';

export function DownloadAll() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = new URLSearchParams(Object.entries({ from, to }).filter(([, v]) => v)).toString();
  const bad = Boolean(from && to && from > to);
  return (
    <Card title="Download all data" className="mb-4">
      <div className="space-y-3 px-5 pb-5 text-sm">
        <p className="text-mute">One Excel file: Summary, Employees, Checklists and tasks, Submissions, Task details, Extra work and feedback,
          Shifts, Holidays, Managers, Messages and Audit log. No passwords, tokens or keys.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label><span className="mb-1 block text-mute">From (optional)</span><input className={`${input} max-w-44`} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label><span className="mb-1 block text-mute">To (optional)</span><input className={`${input} max-w-44`} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
          <a className={`${btnPrimary} h-9 ${bad ? 'pointer-events-none opacity-40' : ''}`} aria-disabled={bad} href={`/api/export${q ? `?${q}` : ''}`} download>Download all data</a>
        </div>
        <p className="text-xs text-mute">{bad ? 'From must be on or before To.' : from || to ? 'Dates limit submissions, task details, feedback, messages and the audit log.' : 'All dates.'}</p>
      </div>
    </Card>
  );
}
