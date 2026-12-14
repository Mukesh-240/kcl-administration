// Runs Setup.gs against an in-memory fake Google (Sheets, Forms, Drive). Checks it is safe to run twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

class Sheet {
  constructor(name, rows = []) { this.name = name; this.rows = rows; this.formUrl = null; }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  getFormUrl() { return this.formUrl; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map(r => r.length)); }
  getRange(r, c, nr, nc) {
    return {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (this.rows[r - 1 + i] ?? [])[c - 1 + j] ?? '')),
      setValues: v => v.forEach((row, i) => { const t = (this.rows[r - 1 + i] ??= []); row.forEach((x, j) => { t[c - 1 + j] = x; }); }),
    };
  }
  appendRow(a) { this.rows.push([...a]); }
  deleteRow(n) { this.rows.splice(n - 1, 1); }
  copyTo(ss) { const c = new Sheet(`Copy of ${this.name}`, this.rows.map(r => [...r])); ss.sheets.push(c); return c; }
}
class SS {
  constructor(id, sheets = []) { this.id = id; this.sheets = sheets; }
  getId() { return this.id; }
  getUrl() { return `https://sheet/${this.id}`; }
  getSheets() { return this.sheets; }
  setSpreadsheetTimeZone(tz) { this.tz = tz; }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) ?? null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
}

function fakeGoogle(main) {
  const files = { [main.id]: main }, forms = {}, props = {}, shares = [];
  let n = 0;
  // A question: setTitle() renames it; every other setter (setRequired, setBounds...) just returns it.
  const item = () => {
    const q = { title: '', getTitle: () => q.title, getType: () => 'CHECKBOX', setTitle: t => ((q.title = t), p), asTextItem: () => ({ createResponse: v => v }) };
    const p = new Proxy(q, { get: (t, k) => (k in t ? t[k] : () => p) });
    return p;
  };
  class Form {
    constructor(title) { this.id = `form${++n}`; this.title = title; this.items = []; forms[this.id] = this; }
    getId() { return this.id; }
    getItems() { return this.items; }
    setDescription() { return this; }
    getPublishedUrl() { return `https://forms/${this.id}/viewform`; }
    getEditUrl() { return `https://forms/${this.id}/edit`; }
    add() { const i = item(); this.items.push(i); return i; }
    addTextItem() { return this.add(); }
    addParagraphTextItem() { return this.add(); }
    addScaleItem() { return this.add(); }
    addMultipleChoiceItem() { return this.add(); }
    addCheckboxItem() { return this.add(); }
    setDestination(_type, ssId) {
      const ss = files[ssId], s = ss.insertSheet(`Form Responses ${ss.sheets.length}`);
      s.formUrl = this.getPublishedUrl();
      s.rows = [['Timestamp', ...this.items.map(i => i.getTitle())]];
    }
    createResponse() { const f = this; return { withItemResponse: v => ({ toPrefilledUrl: () => `${f.getPublishedUrl()}?id=${v}` }) }; }
  }
  const validation = new Proxy({}, { get: () => () => validation });
  const ctx = {
    console: { log() {} },
    Utilities: { formatDate: (d, tz, f) => {
      const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d).split(' ');
      return f.replace('yyyy-MM-dd', day).replace('HH:mm:ss', time).replace('HH:mm', time.slice(0, 5));
    } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    SpreadsheetApp: {
      openById: id => files[id] ?? (() => { throw new Error('no sheet ' + id); })(),
      create: () => { const s = new SS(`ss${++n}`, [new Sheet('Sheet1')]); files[s.id] = s; return s; },
      flush() {},
    },
    FormApp: {
      DestinationType: { SPREADSHEET: 'SPREADSHEET' },
      create: t => new Form(t),
      openById: id => forms[id] ?? (() => { throw new Error('gone'); })(),
      openByUrl: url => Object.values(forms).find(f => f.getPublishedUrl() === url) ?? (() => { throw new Error('gone'); })(),
      createTextValidation: () => validation,
    },
    DriveApp: { getFileById: id => ({ addEditor: e => shares.push(['edit', id, e]), addViewer: e => shares.push(['view', id, e]) }) },
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./Setup.gs', import.meta.url), 'utf8'), ctx);
  ctx.SETUP.MAIN_SHEET_ID = main.id;
  return { gs: ctx, forms, props, files, shares };
}

const snapshot = ({ files, forms }) => JSON.stringify({
  files: Object.values(files).map(s => s.sheets.map(x => [x.name, x.rows])),
  forms: Object.values(forms).map(f => f.items.map(i => i.getTitle())),
});

test('setup on an empty main sheet: tabs, settings, 3 forms on the right tabs; second run changes nothing', () => {
  const main = new SS('MAIN');
  const g = fakeGoogle(main);
  g.gs.setup();

  for (const t of ['Employees', 'Submissions', 'Messages', 'Users', 'Settings', 'AdminLog']) assert.ok(main.getSheetByName(t), t);
  assert.deepEqual(main.getSheetByName('Users').rows[0], ['email', 'role', 'manager_id', 'failed_logins', 'locked_until']);
  assert.deepEqual(main.getSheetByName('Settings').rows.slice(1), [['form_open', 'yes']]);
  assert.deepEqual(main.getSheetByName('Responses').rows[0], ['Timestamp', 'Employee ID', 'Tasks done', 'Reason']);
  const fb = g.files[g.props.FEEDBACK_SHEET_ID];
  assert.notEqual(fb, main);
  assert.deepEqual(fb.getSheetByName('KCL_Review').rows[0], ['Timestamp', 'Name', 'Role', 'Rating', 'What works', 'What to change', 'Missing feature']);
  assert.deepEqual(fb.getSheetByName('Employee_Feedback').rows[0], ['Timestamp', 'Employee ID', 'Other work', 'Rating', 'Suggestion']);
  assert.equal(Object.keys(g.forms).length, 3);

  const before = snapshot(g);
  g.gs.setup();
  assert.equal(snapshot(g), before, 'second run must not add or change anything');
  assert.equal(Object.keys(g.forms).length, 3);
});

test('existing data kept: extra columns stay, missing ones appended, existing setting values untouched', () => {
  const main = new SS('MAIN', [
    new Sheet('Employees', [['employee_id', 'name', 'notes'], ['E9', 'Kept', 'x']]),
    new Sheet('Settings', [['key', 'value'], ['DRY_RUN', 'FALSE']]),
  ]);
  fakeGoogle(main).gs.setup();
  const emp = main.getSheetByName('Employees').rows;
  assert.deepEqual(emp[0].slice(0, 4), ['employee_id', 'name', 'notes', 'phone']);
  assert.deepEqual(emp[1], ['E9', 'Kept', 'x']);
  assert.deepEqual(main.getSheetByName('Settings').rows.slice(1), [['DRY_RUN', 'FALSE'], ['form_open', 'yes']]);
});

test('Responses already linked to the bot\'s form: that form is reused and only missing questions are added', () => {
  const main = new SS('MAIN');
  const g = fakeGoogle(main);
  const old = g.gs.FormApp.create('Existing bot form');
  old.addTextItem().setTitle('Employee ID');
  old.setDestination('SPREADSHEET', 'MAIN');
  main.sheets.at(-1).setName('Responses');
  main.getSheetByName('Responses').rows.push(['2026-12-01 09:00:00', 'E1']);
  g.gs.setup();
  assert.equal(g.props.FORM_checklist, old.getId());
  assert.deepEqual(old.items.map(i => i.getTitle()), ['Employee ID', 'Tasks done', 'Reason']);
  assert.equal(main.getSheetByName('Responses').rows.length, 2);
  assert.equal(main.sheets.filter(s => s.getFormUrl()).length, 1, 'no second form tab');
});

test('an unlinked Responses tab with data is renamed, never deleted', () => {
  const main = new SS('MAIN', [new Sheet('Responses', [['Timestamp', 'Employee ID'], ['old', 'E1']])]);
  fakeGoogle(main).gs.setup();
  const kept = main.sheets.find(s => s.name.startsWith('Responses (before setup '));
  assert.deepEqual(kept.rows[1], ['old', 'E1']);
  assert.ok(main.getSheetByName('Responses').getFormUrl());
});

test('service account gets edit on the main sheet and view on the feedback sheet', () => {
  const g = fakeGoogle(new SS('MAIN'));
  g.gs.SETUP.SERVICE_ACCOUNT = 'sa@x.iam.gserviceaccount.com';
  g.gs.setup();
  assert.deepEqual(g.shares.map(s => [s[0], s[1]]), [['edit', 'MAIN'], ['view', g.props.FEEDBACK_SHEET_ID]]);
});

test('seedTestData: 6 dummy employees, 2 managers, 14 days with all 3 statuses; second run adds nothing', () => {
  const main = new SS('MAIN');
  const g = fakeGoogle(main);
  g.gs.setup();
  g.gs.seedTestData();
  const rows = t => main.getSheetByName(t).rows.slice(1);
  const emp = rows('Employees');
  assert.deepEqual(emp.map(e => e[0]), ['E001', 'E002', 'E003', 'E004', 'E005', 'E006']);
  assert.deepEqual(emp.map(e => e[7]), ['M01', 'M01', 'M01', 'M02', 'M02', 'M02']);
  assert.deepEqual([...new Set(emp.map(e => e[3] + ' ' + e[4]))], ['Morning 14:00', 'Evening 22:00', 'Night 06:00']);
  assert.ok(emp.every(e => /^\+91 00000 0000\d$/.test(e[2]) && /\(dummy\)/.test(e[1])));
  assert.ok(emp.every(e => e[6].includes('?id=' + e[0])), 'form link prefilled with the ID');
  const subs = rows('Submissions');
  // 14 shift dates each; before 07:00 IST yesterday's Night shift is still left to the bot.
  assert.ok(subs.length === 6 * 14 || subs.length === 6 * 14 - 2, String(subs.length));
  const night = subs.filter(s => s[2] === 'Night' && s[5]);
  assert.ok(night.length && night.every(s => s[5].slice(0, 10) > s[1]), 'night submissions fall the morning after their shift date');
  assert.ok(subs.filter(s => s[5]).every(s => (s[7] === 'Late') === (s[5].slice(11, 16) > ({ Morning: '14:00', Evening: '22:00', Night: '06:00' })[s[2]])));
  assert.deepEqual([...new Set(subs.map(s => s[7]))].sort(), ['Late', 'Not submitted', 'On time']);
  assert.ok(rows('Responses').some(r => r[3]), 'some reasons filled');
  assert.ok(rows('Messages').every(m => m[4] === 'dry run'));
  assert.deepEqual(rows('Users').map(u => u.slice(0, 3)), [['owner@kcl.test', 'owner', ''], ['md@kcl.test', 'md', ''], ['manager@kcl.test', 'manager', 'M01']]);
  const fb = g.files[g.props.FEEDBACK_SHEET_ID].getSheetByName('Employee_Feedback').rows.slice(1);
  assert.ok(fb.some(r => r.slice(2).every(v => v === '')), 'one submission with every optional answer empty');

  const before = snapshot(g);
  g.gs.seedTestData();
  assert.equal(snapshot(g), before);
});

test('seedTestData: backs up Employees, removes only the old General-shift E001/E002, then seeds all three shifts', () => {
  const main = new SS('MAIN', [new Sheet('Employees', [
    ['employee_id', 'name', 'phone', 'shift', 'deadline', 'tasks_total', 'form_link'],
    ['E001', 'Test One', '910000000001', 'General', '18:00', '3', 'https://example.com/form'],
    ['E002', 'Test Two', '910000000002', 'General', '18:00', '3', 'https://example.com/form'],
    ['E900', 'Keep me', '910000000009', 'General', '18:00', '3', ''],
  ])]);
  const g = fakeGoogle(main);
  g.gs.setup();
  assert.equal(main.tz, 'Asia/Kolkata', 'copied sheet moved off America/Los_Angeles');
  g.gs.seedTestData();
  const backup = main.getSheets().find(s => s.name.startsWith('Employees backup '));
  assert.deepEqual(backup.rows.slice(1).map(r => r[0]), ['E001', 'E002', 'E900']);
  const emp = main.getSheetByName('Employees').rows.slice(1);
  assert.deepEqual(emp.map(r => r[0]), ['E900', 'E001', 'E002', 'E003', 'E004', 'E005', 'E006']);
  assert.deepEqual([...new Set(emp.slice(1).map(r => r[3]))], ['Morning', 'Evening', 'Night']);
  g.gs.seedTestData(); // second run: no new backup, nothing added
  assert.equal(main.getSheets().filter(s => s.name.startsWith('Employees backup ')).length, 1);
  assert.equal(main.getSheetByName('Employees').rows.length, 8);
});
