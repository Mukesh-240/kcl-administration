// Excel in and out, for the server (write-excel-file/node) and the browser (write-excel-file/browser) alike.
// Writing: a small sheet spec -> write-excel-file's arguments: bold frozen header, filters, widths, real dates, and
// every text cell typed and formatted as Text (@), so IDs and phones stay text and "=…", "+…", "-…", "@…" are never
// formulas. Reading: one sheet's cells as text. A formula is read as its own text ("=1+1"), never its result, and every
// write to Google Sheets is RAW, so an uploaded "=…" is stored as plain text too.
import { strFromU8, unzipSync } from 'fflate';
import { getCellAddress, insertElementMarkupAccordingToOrderOfSiblings, sanitizeAttributeValue, sanitizeTextContent } from 'write-excel-file/utility';

export type Cell = string | number | Date | null;
export type SheetSpec = {
  name: string;
  head: string[];
  rows: Cell[][];
  /** Empty Text-formatted rows below the data (a template: typed IDs keep leading zeros, "=…" stays text). */
  blankRows?: number;
  /** Dropdowns: column index -> a range of allowed values, e.g. "'Instructions'!$H$2:$H$9". */
  lists?: Record<number, string>;
};

const STAMP = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
/** "2026-12-14" or "2026-12-14 09:30:00" (IST wall clock, as the sheet keeps it) -> a Date Excel shows as written. */
export function asDate(s: string): Date | string {
  const m = STAMP.exec(String(s ?? '').trim());
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))) : s;
}
const hasTime = (d: Date) => d.getUTCHours() + d.getUTCMinutes() + d.getUTCSeconds() > 0;

function cell(v: Cell) {
  if (v instanceof Date) return { value: v, type: Date, format: hasTime(v) ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd' };
  if (typeof v === 'number') return { value: v, type: Number };
  return { value: v ?? '', type: String, format: '@' };
}
const shown = (v: Cell) => (v instanceof Date ? (hasTime(v) ? 16 : 10) : String(v ?? '').length);
const WIDTH = { min: 8, max: 50, sample: 500 };
const width = (head: string, rows: Cell[][], j: number) =>
  Math.min(WIDTH.max, Math.max(WIDTH.min, head.length + 3, ...rows.slice(0, WIDTH.sample).map(r => shown(r[j]) + 2)));

/** Dropdowns, written as Excel data validation (Google Sheets and LibreOffice read it too). */
const dropdowns = {
  files: { transform: { 'xl/worksheets/sheet{id}.xml': {
    transform(xml: string, o: { lists?: SheetSpec['lists']; listRows?: number }) {
      const entries = Object.entries(o.lists ?? {});
      if (!entries.length) return xml;
      const last = (o.listRows ?? 1) + 1;
      const rules = entries.map(([j, ref]) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" ` +
        `errorTitle="Not in the list" error="${sanitizeAttributeValue('Pick a value from the list (see the Instructions tab).')}" ` +
        `sqref="${getCellAddress(1, +j)}:${getCellAddress(last - 1, +j)}"><formula1>${sanitizeTextContent(ref)}</formula1></dataValidation>`);
      return insertElementMarkupAccordingToOrderOfSiblings(xml, 'xl/worksheets/sheet{id}.xml', 'worksheet',
        `<dataValidations count="${rules.length}">${rules.join('')}</dataValidations>`);
    },
  } } },
};

/** Arguments for writeXlsxFile(sheets, options), from either its /node or its /browser build. */
export function toWorkbook(specs: SheetSpec[]) {
  const sheets = specs.map(s => {
    const blank = Array.from({ length: s.blankRows ?? 0 }, () => s.head.map(() => cell('')));
    return {
      sheet: s.name,
      data: [s.head.map(h => ({ value: h, type: String, fontWeight: 'bold' as const })), ...s.rows.map(r => s.head.map((_, j) => cell(r[j] ?? null))), ...blank],
      columns: s.head.map((h, j) => ({ width: width(h, s.rows, j) })),
      stickyRowsCount: 1,
      autoFilter: { from: { row: 1, column: 1 }, to: { row: Math.max(2, s.rows.length + 1), column: s.head.length } },
      lists: s.lists, listRows: Math.max(s.rows.length + (s.blankRows ?? 0), 1),
    };
  });
  return { sheets, options: { features: [dropdowns] } };
}

// ---------- reading ----------
export class XlsxError extends Error {}
const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m);
const attrs = (s: string): Record<string, string> => Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map(m => [m[1], unxml(m[2])]));
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1])).join('');
const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
// 9.87654321E9 (a long number Excel kept as a float) -> "9876543210".
const plain = (v: string) => (/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(v) && Number.isInteger(Number(v)) ? Number(v).toFixed(0) : v);

/**
 * The cells of the sheet called `name` (else the first sheet), as trimmed text, row by row.
 * ponytail: regex over the sheet XML, enough for files saved by Excel, Google Sheets and LibreOffice. Not handled:
 * namespace-prefixed tags (<x:c>) and cells without an r="A1" address. Use a full XML parser if one ever turns up.
 */
export function readSheet(bytes: Uint8Array, name: string): string[][] {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new XlsxError('This is not an .xlsx file. Save it as Excel (.xlsx) and upload again.'); }
  const get = (p: string) => (files[p] ? strFromU8(files[p]) : '');
  const sheets = [...get('xl/workbook.xml').matchAll(/<sheet\b([^>]*?)\/?>/g)].map(m => attrs(m[1]));
  if (!sheets.length) throw new XlsxError('This file has no sheets.');
  const pick = sheets.find(s => (s.name ?? '').trim().toLowerCase() === name.toLowerCase()) ?? sheets[0];
  const rid = Object.entries(pick).find(([k]) => /(^|:)id$/.test(k) && k !== 'sheetId')?.[1];
  const rels = [...get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*?)\/?>/g)].map(m => attrs(m[1]));
  const target = rels.find(r => r.Id === rid)?.Target ?? '';
  const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  const rows: string[][] = [];
  for (const m of get(path).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const a = attrs(m[1]), body = m[2] ?? '';
    const at = /^([A-Z]+)(\d+)$/.exec(a.r ?? '');
    if (!at) continue;
    const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body)?.[1];
    const v = unxml(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
    const text = f ? '=' + unxml(f)
      : a.t === 's' ? shared[Number(v)] ?? ''
      : a.t === 'inlineStr' ? texts(body)
      : a.t === 'b' ? (v === '1' ? 'TRUE' : 'FALSE')
      : plain(v);
    (rows[Number(at[2]) - 1] ??= [])[colIndex(at[1])] = text.trim();
  }
  return Array.from(rows, r => Array.from(r ?? [], c => c ?? ''));
}
