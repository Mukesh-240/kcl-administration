// Imports KCL's setup workbook into People, Shifts, Managers and Roles/Checklists/Tasks/Assignments
// (each designation's task list becomes a role plus a checklist of the same name; existing ones are left alone).
// Preview (default, writes nothing, needs no credentials):
//   python -P scripts/workbook-to-json.py "C:/Users/<you>/Downloads/KMOULD Activity Bot Setup Data (1).xlsx" | node scripts/import-workbook.ts
// Write, only after the preview is approved, and only to the sheet named on the command line (first a COPY):
//   ... | node --env-file=.env.local scripts/import-workbook.ts --write --sheet=<spreadsheet id>
// Writing needs the tabs from structure() and appends only rows whose key is new; a row already in the sheet is
// never changed (differences are listed). The preview never prints names or phone numbers.
import { readFileSync } from 'node:fs';
import { appendRows, readTabsRaw } from '../lib/sheets.ts';
import { nowIST } from '../lib/time.ts';
import { fromDesignations, roleFor } from '../lib/checklists.ts';
import { diffWithSheet, planImport, type Note } from '../lib/workbook.ts';

const TABS = ['Shifts', 'Managers', 'People'] as const; // Shifts and Managers first: People refers to them
const MODEL = ['Roles', 'Checklists', 'Tasks', 'Assignments'] as const;
const args = process.argv.slice(2);
const write = args.includes('--write');
const sheetId = args.find(a => a.startsWith('--sheet='))?.slice(8);

const input = readFileSync(0, 'utf8');
if (!input.trim()) { console.error('No workbook JSON on stdin. See the usage at the top of this file.'); process.exit(1); }
const plan = planImport(JSON.parse(input));
const line = (n: Note) => `  ${n.sheet}${n.row ? ` row ${n.row}` : ''}${n.id ? ` · ${n.id}` : ''}: ${n.text}`;

console.log('Rows read:', [...TABS, 'Checklists'].map(t => `${t} ${plan[t as keyof typeof plan].length}`).join(', '));
console.log(`\nProblems (${plan.problems.length}):`); plan.problems.forEach(n => console.log(line(n)));
console.log(`\nChanges made while importing (${plan.changes.length}):`); plan.changes.forEach(n => console.log(line(n)));
console.log('\nNot imported:'); plan.skipped.forEach(s => console.log('  ' + s));

if (!write) { console.log('\nPreview only: nothing was written.'); process.exit(0); }
if (!sheetId) { console.error('\n--write needs --sheet=<spreadsheet id>, so the target is always named on purpose.'); process.exit(1); }

const existing = await readTabsRaw([...TABS, ...MODEL, 'Audit log'], sheetId);
if (!existing) { console.error('\nThe sheet is missing a tab (People, Roles, Tasks, …). Run structure() on it first.'); process.exit(1); }
const summary: string[] = [];
const add = fromDesignations(plan.Checklists, { Roles: existing.Roles, Checklists: existing.Checklists, Tasks: existing.Tasks, Assignments: existing.Assignments });
for (const t of MODEL) { await appendRows(t, add[t], sheetId); summary.push(`${t}: ${add[t].length} added`); }
const roles = [...existing.Roles, ...add.Roles];
plan.People = plan.People.map(p => ({ ...p, role_id: roleFor(p, roles)?.role_id ?? '' }));
for (const t of TABS) {
  const d = diffWithSheet(t, plan[t], existing[t]);
  await appendRows(t, d.add, sheetId);
  summary.push(`${t}: ${d.add.length} added, ${d.same.length} already there`);
  d.different.forEach(x => console.log(`  ${t} · ${x.id}: already in the sheet with different ${x.fields.join(', ')}; not changed`));
}
await appendRows('Audit log', [{ timestamp: nowIST(), email: 'import script', action: 'import.workbook', target: 'People, Shifts, Managers, Roles, Checklists, Tasks, Assignments',
  new_value: summary.join('; ') }], sheetId);
console.log('\nWritten:\n  ' + summary.join('\n  '));
