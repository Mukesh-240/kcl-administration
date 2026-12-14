'use client';
// Every table: free-text search, dropdown filters, Excel export of exactly what is shown.
import { useMemo, useState, type ReactNode } from 'react';
import { todayIST } from '@/lib/time.ts';
import { btn, input } from './ui.tsx';

export type Col<T> = { key: string; label: string; filter?: boolean; render?: (r: T) => ReactNode };
const MAX_ROWS = 500; // ponytail: render cap, not a data cap; export includes every filtered row.

const cell = (r: object, k: string) => String((r as Record<string, unknown>)[k] ?? '');

export function DataTable<T extends object>({ rows, cols, name, toolbar }: {
  rows: T[]; cols: Col<T>[]; name: string; toolbar?: ReactNode;
}) {
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});

  const options = useMemo(() => Object.fromEntries(cols.filter(c => c.filter).map(c =>
    [c.key, [...new Set(rows.map(r => cell(r, c.key)))].filter(Boolean).sort()])), [rows, cols]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(r =>
      Object.entries(filters).every(([k, v]) => !v || cell(r, k) === v) &&
      (!needle || cols.some(c => cell(r, c.key).toLowerCase().includes(needle))));
  }, [rows, cols, q, filters]);

  async function exportXlsx() {
    const { default: writeXlsxFile } = await import('write-excel-file/browser');
    await writeXlsxFile([cols.map(c => c.label), ...shown.map(r => cols.map(c => cell(r, c.key)))])
      .toFile(`${name}-${todayIST()}.xlsx`);
  }

  const visible = shown.slice(0, MAX_ROWS);
  const [head, ...rest] = cols;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search this list" aria-label="Search" className={`${input} pl-8`} />
        </div>
        {cols.filter(c => c.filter).map(c => (
          <select key={c.key} aria-label={`Filter by ${c.label}`} value={filters[c.key] ?? ''}
            onChange={e => setFilters({ ...filters, [c.key]: e.target.value })}
            className="h-9 rounded-md border border-line bg-card px-2 text-sm text-ink hover:border-[#d4d4d8] focus:border-accent focus:outline-none">
            <option value="">All {c.label.toLowerCase()}</option>
            {options[c.key].map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        ))}
        {toolbar}
        <span className="ml-auto text-xs tabular-nums text-mute">{shown.length} of {rows.length}</span>
        <button onClick={exportXlsx} disabled={!shown.length}
          className={`${btn} gap-1.5`}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14" /></svg>
          Export
        </button>
      </div>

      {/* Phones: one card per row */}
      <ul className="glass divide-y divide-line overflow-hidden rounded-md sm:hidden">
        {visible.map((r, i) => (
          <li key={i} className="p-3 text-sm">
            <div className="mb-2 font-semibold">{head.render ? head.render(r) : cell(r, head.key)}</div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {rest.map(c => {
                const v = c.render ? c.render(r) : cell(r, c.key);
                return v === '' || v === false || v == null ? null : (
                  <div key={c.key} className="min-w-0"><dt className="text-[11px] text-mute">{c.label}</dt><dd className="break-words">{v}</dd></div>
                );
              })}
            </dl>
          </li>
        ))}
      </ul>

      {/* Tablet and up: table */}
      <div className="glass hidden overflow-x-auto rounded-md sm:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-xs text-mute">
            <tr>{cols.map(c => <th key={c.key} className="whitespace-nowrap px-3 py-2 font-medium">{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <tr key={i} className="border-t border-line transition-colors hover:bg-hover">
                {cols.map(c => <td key={c.key} className="px-3 py-2 align-top">{c.render ? c.render(r) : cell(r, c.key)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && <p className="glass rounded-md px-3 py-10 text-center text-sm text-mute">No rows match.</p>}
      {shown.length > MAX_ROWS && <p className="text-xs text-mute">Showing first {MAX_ROWS}. Narrow the search, or export to see all.</p>}
    </div>
  );
}
