// Excel download and employee upload. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import writeXlsxFile from 'write-excel-file/node';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { makeDemo } from './demo.ts';
import { exportSheets } from './exportAll.ts';
import { errorSheet, fingerprint, planImport, rowsFromSheet, templateSheets, TEMPLATE_COLS, TEMPLATE_SHEET, type Upload } from './peopleImport.ts';
import type { Snapshot } from './schema.ts';
import { readSheet, toWorkbook, type SheetSpec } from './xlsx.ts';

async function bytes(specs: SheetSpec[]): Promise<Uint8Array> {
  const { sheets, options } = toWorkbook(specs);
  const write = writeXlsxFile as unknown as (s: unknown, o: unknown) => { toBuffer(): Promise<Buffer> };
  return new Uint8Array(await write(sheets, options).toBuffer());
}
const snap = (): Snapshot => structuredClone(makeDemo()) as Snapshot;
const up = (o: Partial<Upload>, line: number): Upload => ({ ...Object.fromEntries(TEMPLATE_COLS.map(c => [c, ''])), ...o, line } as Upload);

test('xlsx: text stays text, formulas never written, frozen header and filter', async () => {
  const b = await bytes([{ name: 'Data', head: ['id', 'note', 'when'], rows: [['007', '=1+1', new Date(Date.UTC(2026, 11, 14, 9, 30))], ['+91 98', '@x', null]] }]);
  const cells = readSheet(b, 'Data');
  assert.deepEqual(cells.slice(0, 2).map(r => r.slice(0, 2)), [['id', 'note'], ['007', '=1+1']]);
  assert.equal(Math.round(Number(cells[1][2]) * 24 * 60), Math.round((46370 + 9.5 / 24) * 24 * 60)); // 2026-12-14 09:30
  assert.deepEqual(cells[2].slice(0, 2), ['+91 98', '@x']);
  const xml = strFromU8(unzipSync(b)['xl/worksheets/sheet1.xml']);
  assert.match(xml, /state="frozen"/);
  assert.match(xml, /<autoFilter ref="A1:C3"\/>/);
  assert.doesNotMatch(xml, /<f>/); // no formula cells, ever
});

test('xlsx: a real formula cell in an upload is read as its text, not its result', () => {
  const file = zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Other" sheetId="2" r:id="rId2"/><sheet name="Employees" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Target="worksheets/sheet1.xml" Id="rId1" Type="x"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>employee_id</t></si><si><r><t>na</t></r><r><t>me</t></r></si><si><t>phone</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>E9</t></is></c><c r="B2" t="str"><f>HYPERLINK(&quot;x&quot;)</f><v>x</v></c><c r="C2"><v>9.87654321E9</v></c></row></sheetData></worksheet>'),
  });
  assert.deepEqual(readSheet(file, 'Employees'), [['employee_id', 'name', 'phone'], ['E9', '=HYPERLINK("x")', '9876543210']]);
});

test('template: dropdowns from current roles/shifts/managers, Instructions tab with an example row', async () => {
  const s = snap();
  const specs = templateSheets(s);
  assert.deepEqual(specs.map(x => x.name), ['Employees', 'Instructions']);
  assert.deepEqual(specs[0].head, [...TEMPLATE_COLS]);
  const xml = strFromU8(unzipSync(await bytes(specs))['xl/worksheets/sheet1.xml']);
  assert.match(xml, /<dataValidations count="7">/);
  assert.match(xml, /sqref="D2:D501"><formula1>'Instructions'!\$N\$2:\$N\$\d+<\/formula1>/);
  const roles = s.Roles.filter(r => r.active !== 'N').map(r => r.name);
  assert.deepEqual(specs[1].rows.slice(0, roles.length).map(r => r[13]), roles);
  assert.ok(specs[1].rows.some(r => r[0] === 'employee_id' && r[1] === 'name'), 'example header row');
});

test('upload: good file adds and changes; blank cells keep data; the same file twice adds nobody', () => {
  const s = snap();
  const p = s.People[0], role = s.Roles[0], shift = s.Shifts.find(x => x.shift)!.shift, mgr = s.Managers[0].title;
  const rows = [
    up({ employee_id: 'N100', name: 'New Person', phone: '98765 43210', role: role.name, shift_type: 'rotating', current_shift: shift, weekly_off: 'Monday', reporting_manager: mgr }, 2),
    up({ employee_id: p.employee_id, department: 'Changed Dept' }, 3), // only department: name, phone, role untouched
    up({ employee_id: s.People[1].employee_id, name: s.People[1].name }, 4), // nothing new
  ];
  const plan = planImport(rows, s);
  assert.deepEqual(plan.counts, { new: 1, changed: 1, same: 1, error: 0 });
  assert.equal(plan.adds[0].phone, '919876543210');
  assert.equal(plan.adds[0].role_id, role.role_id);
  assert.equal(plan.adds[0].weekly_off, 'Mon');
  assert.equal(plan.adds[0].shift_type, 'Rotating');
  assert.deepEqual(plan.edits, [{ id: p.employee_id, patch: { department: 'Changed Dept' } }]);
  assert.ok(plan.log.every(l => l.reason === 'Excel upload'));

  s.People.push({ ...plan.adds[0] }); // as if saved; then the same file again
  s.People[0] = { ...s.People[0], ...plan.edits[0].patch };
  assert.deepEqual(planImport(rows, s).counts, { new: 0, changed: 0, same: 3, error: 0 });
});

test('upload: errors listed per row with reasons, and downloadable as a re-uploadable file', () => {
  const s = snap();
  const rows = [
    up({ employee_id: 'D1', name: 'A', phone: '12345' }, 2),
    up({ employee_id: 'd1', name: 'B' }, 3),
    up({ employee_id: 'X1', name: 'C', role: 'Astronaut', current_shift: 'Z9', reporting_manager: 'Nobody', active: 'maybe' }, 4),
    up({ employee_id: '=cmd', name: '@bad' }, 5),
    up({ employee_id: 'X2' }, 6),
    up({ employee_id: 'OK1', name: 'Fine', phone: '7000000001' }, 7),
  ];
  const plan = planImport(rows, s);
  assert.deepEqual(plan.counts, { new: 1, changed: 0, same: 0, error: 5 });
  const why = (line: number) => plan.rows.find(r => r.line === line)!.errors.join(' | ');
  assert.match(why(2), /phone "12345" is not a 10-digit/);
  assert.match(why(2), /more than one row \(rows 2, 3\)/);
  assert.match(why(3), /more than one row/);
  assert.match(why(4), /role "Astronaut" is not a role/);
  assert.match(why(4), /current_shift "Z9"/);
  assert.match(why(4), /reporting_manager "Nobody"/);
  assert.match(why(4), /active "maybe" must be Y or N/);
  assert.match(why(5), /employee_id may only have/);
  assert.match(why(6), /name is required/);
  const file = errorSheet(rows, plan.rows);
  assert.equal(file.name, TEMPLATE_SHEET);
  assert.equal(file.rows.length, 5);
  assert.equal(file.head.at(-1), 'errors');
});

test('upload: headers matched by name, blank rows skipped, wrong files refused', () => {
  const rows = rowsFromSheet([['Employee ID', 'Name', 'extra'], ['E1', 'Ann', 'x'], [], ['', '', '']]);
  assert.deepEqual(rows.map(r => [r.line, r.employee_id, r.name, r.phone]), [[2, 'E1', 'Ann', '']]);
  assert.throws(() => rowsFromSheet([['foo']]), /template's headers/);
  assert.throws(() => planImport([], snap()), /no employee rows/);
  assert.throws(() => readSheet(new Uint8Array([1, 2, 3]), 'x'), /not an .xlsx file/);
});

test('export: every tab, names next to IDs, newest first, date range, no secrets', () => {
  const s = snap();
  s['Audit log'].push({ timestamp: '2026-12-14 10:00:00', email: 'o@x', action: 'whatsapp.settings', target: 'wa_config', field: 'token', old_value: 'abcd', new_value: 'wxyz' });
  const meta = { by: 'o@x', at: '2026-12-14 10:00:00' };
  const specs = exportSheets(s, {}, meta);
  assert.deepEqual(specs.map(x => x.name), ['Summary', 'Employees', 'Checklists and tasks', 'Submissions', 'Task details',
    'Extra work and feedback', 'Shifts', 'Holidays', 'Managers', 'Messages', 'Audit log']);
  assert.doesNotMatch(JSON.stringify(specs), /wxyz|abcd/);
  const subs = specs.find(x => x.name === 'Submissions')!;
  assert.deepEqual(subs.head.slice(0, 3), ['date', 'employee_id', 'name']);
  const times = subs.rows.map(r => (r[0] as Date).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  assert.ok(subs.rows.every(r => r[2]), 'every ID has its name');
  const day = (subs.rows[0][0] as Date).toISOString().slice(0, 10);
  const one = exportSheets(s, { from: day, to: day }, meta).find(x => x.name === 'Submissions')!;
  assert.ok(one.rows.length > 0 && one.rows.length < subs.rows.length);
});

test('upload: a value changed after the preview is caught, even with the same counts', () => {
  const s = snap(), id = s.People[0].employee_id;
  const rows = [up({ employee_id: id, department: 'New Dept' }, 2)];
  const before = planImport(rows, s);
  assert.equal(fingerprint(planImport(rows, s)), fingerprint(before), 'same sheet, same fingerprint');
  s.People[0] = { ...s.People[0], department: 'Edited meanwhile' };
  const after = planImport(rows, s);
  assert.deepEqual(after.counts, before.counts);
  assert.notEqual(fingerprint(after), fingerprint(before));
});

test('export: no login data (login emails of managers, sign-in and user audit rows)', () => {
  const s = snap();
  s.Managers[0].login_email = 'manager-login@x';
  for (const action of ['login.locked', 'user.edit']) s['Audit log'].push({ timestamp: '2026-12-14 10:00:00', email: 'o@x', action, target: 'who-signs-in@x' });
  const out = JSON.stringify(exportSheets(s, {}, { by: 'o@x', at: '2026-12-14 10:00:00' }));
  assert.doesNotMatch(out, /manager-login@x|who-signs-in@x|login_email/);
});
