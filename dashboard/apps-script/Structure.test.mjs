// Runs Structure.gs (with kcl_bot.gs, which it shares helpers with) against an in-memory fake spreadsheet.
// Formatting calls are recorded, not rendered; this checks data, tabs, forms, batching and idempotence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const formatDate = (d, _tz, f) => {
  const [day, time] = parts.format(d).split(' ');
  return f.replace('yyyy-MM-dd', day).replace('yyyy-MM', day.slice(0, 7)).replace('HH:mm:ss', time).replace('HH:mm', time.slice(0, 5));
};
// Any formatting method we do not model: record it and return the same object, so chains keep working.
const plain = v => JSON.parse(JSON.stringify(v)); // vm arrays have another realm's prototype
const chain = (obj, log) => new Proxy(obj, {
  get: (t, k) => (k in t ? t[k] : (...a) => { log.push(k); return chain(t, log); }),
});

function fakeSheet(name, log, ss) {
  const s = {
    name, grid: [], hidden: false, maxRows: 1000, maxCols: 26, formUrl: '', id: Math.floor(Math.random() * 1e6), prot: [],
    getName: () => s.name, setName: n => { s.name = n; return p; }, getSheetId: () => s.id, getParent: () => ss,
    getFormUrl: () => s.formUrl, isSheetHidden: () => s.hidden,
    hideSheet: () => { s.hidden = true; return p; }, showSheet: () => { s.hidden = false; return p; },
    getLastRow: () => s.grid.length, getLastColumn: () => Math.max(0, ...s.grid.map(r => r.length)),
    getMaxRows: () => Math.max(s.maxRows, s.grid.length), getMaxColumns: () => s.maxCols,
    deleteColumns: (c, n) => { s.maxCols -= n; }, insertColumnsAfter: (c, n) => { s.maxCols += n; },
    deleteRows: (r, n) => { s.maxRows -= n; },
    insertRowsAfter: (r, n) => { if (r < s.grid.length) { s.grid.splice(r, 0, ...Array.from({ length: n }, () => [])); s.notes.splice(r, 0, ...Array.from({ length: n }, () => [])); } s.maxRows += n; },
    insertRowsBefore: (r, n) => { s.grid.splice(r - 1, 0, ...Array.from({ length: n }, () => [])); s.notes.splice(r - 1, 0, ...Array.from({ length: n }, () => [])); s.maxRows += n; },
    appendRow: a => { s.grid.push(a.map(String)); },
    clear: () => { s.grid = []; return p; },
    getBandings: () => [], getProtections: () => s.prot.filter(w => !w.x.gone),
    protect: () => prot(), getDataRange: () => range(1, 1, s.grid.length, s.getLastColumn()),
    getRange: (r, c, nr = 1, nc = 1) => range(r, c, nr, nc),
  };
  const prot = () => { const x = { d: '', gone: false }; const w = chain({ x,
    setDescription: d => { x.d = d; }, getDescription: () => x.d, remove: () => { x.gone = true; },
    getEditors: () => [], removeEditors: () => {}, canDomainEdit: () => false, addEditor: () => {} }, log); s.prot.push(w); return w; };
  // Dropdowns per column (data rows only). Like Sheets: a value outside the list is rejected, and a header typed into the
  // next empty column inherits the dropdown of the column to its left (how the copy's Reminders tab broke).
  s.dv = {};
  s.notes = []; // cell notes, row by row like grid
  const check = (row, col, x) => {
    const list = row > 1 && s.dv[col];
    if (list && x !== '' && !list.includes(String(x))) throw new Error(`The data you entered in cell ${String.fromCharCode(64 + col)}${row} violates the data validation rules`);
  };
  const write = (row, col, x) => {
    check(row, col, x);
    const g = (s.grid[row - 1] ||= []);
    if (row === 1 && col > s.getLastColumn() && s.dv[col - 1] && !(col in s.dv)) s.dv[col] = s.dv[col - 1];
    while (g.length < col - 1) g.push('');
    g[col - 1] = String(x);
  };
  const cols = (c, nc) => Array.from({ length: nc }, (_, j) => c + j);
  const range = (r, c, nr, nc) => chain({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.grid[r - 1 + i] || [])[c - 1 + j] ?? '')),
    getDisplayValues() { return this.getValues().map(row => row.map(String)); },
    setValues: v => { v.forEach((row, i) => row.forEach((x, j) => check(r + i, c + j, x))); v.forEach((row, i) => row.forEach((x, j) => write(r + i, c + j, x))); },
    setValue: v => write(r, c, v),
    getValue: () => (s.grid[r - 1] || [])[c - 1] ?? '',
    getNote: () => (s.notes[r - 1] || [])[c - 1] ?? '',
    setNote: n => { (s.notes[r - 1] ||= [])[c - 1] = n; },
    getNotes: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.notes[r - 1 + i] || [])[c - 1 + j] ?? '')),
    setNotes: v => v.forEach((row, i) => row.forEach((x, j) => { (s.notes[r - 1 + i] ||= [])[c - 1 + j] = x; })),
    setDataValidation: rule => { log.push('setDataValidation'); cols(c, nc).forEach(k => { s.dv[k] = rule.list || null; }); return range(r, c, nr, nc); },
    clearDataValidations: () => { log.push('clearDataValidations'); cols(c, nc).forEach(k => { s.dv[k] = null; }); return range(r, c, nr, nc); },
    protect: () => prot(),
  }, log);
  const p = chain(s, log);
  return p;
}

function load({ people = [], checklists = [], props = {} } = {}) {
  const log = [], sheets = [], forms = [], triggers = [];
  const ss = chain({
    getSheetByName: n => sheets.find(s => s.getName() === n) || null,
    insertSheet: n => { const s = fakeSheet(n, log, ss); sheets.push(s); return s; },
    getSheets: () => sheets, getId: () => 'MAIN', setSpreadsheetTimeZone: () => {},
    // Like Sheets: an A1 range on a tab that does not exist yet throws.
    getRange: a1 => { const n = a1.split('!')[0]; const t = sheets.find(x => x.getName() === n);
      if (!t) throw new Error('Range not found'); return t.getRange(2, 1); },
  }, log);
  const add = (n, rows) => { const s = ss.insertSheet(n); rows.forEach(r => s.appendRow(r)); return s; };
  add('People', [['employee_id', 'name', 'phone', 'designation', 'department', 'shift_type', 'current_shift', 'weekly_off',
    'night_eligible', 'reporting_manager', 'active', 'tab', 'updated_at'], ...people]);
  add('Checklists', [['designation', 'task_no', 'task', 'frequency', 'shifts', 'mandatory', 'active'], ...checklists]);
  const fb = fakeSheet('KCL_Review', log, null);
  fb.appendRow(['Timestamp', 'Name', 'What works']);
  const feedback = { getSheets: () => [fb] };

  const newForm = title => {
    const id = 'FORM' + forms.length, items = [];
    // Typed items: choices may navigate to a page break (recorded by its title), page breaks have a go-to.
    const nav = x => (x && typeof x === 'object' ? x.title : x);
    const item = type => () => { const it = chain({ type, title: '', choices: [], goTo: null, getType: () => type, getTitle: () => it.title,
      setTitle: t => { it.title = t; return it; }, setChoiceValues: c => { it.choices = c; return it; },
      createChoice: (v, to) => ({ v, to: nav(to) }), setChoices: c => { it.choices = c; return it; },
      setGoToPage: p => { it.goTo = nav(p); return it; },
      asCheckboxItem: () => it, asTextItem: () => it, asMultipleChoiceItem: () => it, asPageBreakItem: () => it, asScaleItem: () => it,
      asParagraphTextItem: () => it, getIndex: () => items.indexOf(it), createResponse: v => ({ v }) }, log); items.push(it); return it; };
    const f = chain({ id, title, items, progress: false, thanks: '', getId: () => id, getItems: t => items.filter(i => !t || i.type === t),
      getPublishedUrl: () => 'https://forms/' + id + '/viewform', getEditUrl: () => 'https://forms/' + id + '/edit',
      addTextItem: item('TEXT'), addCheckboxItem: item('CHECKBOX'), addParagraphTextItem: item('PARAGRAPH_TEXT'),
      addMultipleChoiceItem: item('MULTIPLE_CHOICE'), addPageBreakItem: item('PAGE_BREAK'), addScaleItem: item('SCALE'),
      setProgressBar: b => { f.progress = b; return f; }, setConfirmationMessage: m => { f.thanks = m; return f; },
      setTitle: t => { f.title = t; return f; },
      moveItem: (from, to) => { const [x] = items.splice(from, 1); items.splice(to, 0, x); return x; },
      deleteItem: it => { items.splice(items.indexOf(it), 1); },
      setDestination: () => { const s = ss.insertSheet('Form Responses ' + forms.length); s.formUrl = 'https://forms/' + id + '/viewform'; return f; },
      createResponse: () => { let v = ''; const r = { withItemResponse: x => { v = x.v; return r; }, toPrefilledUrl: () => 'https://forms/' + id + '/viewform?entry.1=' + v }; return r; },
    }, log);
    forms.push(f); return f;
  };
  const store = { ...props };
  const ctx = {
    Date, console, JSON, Math, Object, Array, String, Number,
    SpreadsheetApp: { getActive: () => ss, openById: () => feedback, flush: () => {},
      BandingTheme: {}, ProtectionType: { SHEET: 'S', RANGE: 'R' },
      newDataValidation: () => { const b = chain({ list: null, requireValueInList: l => { b.list = plain(l); return b; }, build: () => ({ list: b.list }) }, log); return b; }, newConditionalFormatRule: () => chain({ build: () => ({}) }, log) },
    FormApp: { create: newForm, openById: id => { const f = forms.find(x => x.getId() === id); if (!f) throw new Error('gone'); return f; },
      DestinationType: { SPREADSHEET: 'S' }, PageNavigationType: { SUBMIT: 'SUBMIT' },
      ItemType: { CHECKBOX: 'CHECKBOX', TEXT: 'TEXT', PARAGRAPH_TEXT: 'PARAGRAPH_TEXT', MULTIPLE_CHOICE: 'MULTIPLE_CHOICE', PAGE_BREAK: 'PAGE_BREAK', SCALE: 'SCALE' } },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => store[k] ?? null, setProperty: (k, v) => { store[k] = v; }, deleteProperty: k => { delete store[k]; } }) },
    ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: h => ({ timeBased: () => ({ after: () => ({ create: () => triggers.push({ getHandlerFunction: () => h }) }) }) }) },
    Utilities: { formatDate, DigestAlgorithm: { MD5: 'md5' }, computeDigest: (_a, s) => [...createHash('md5').update(s).digest()],
      base64Encode: b => Buffer.from(b).toString('base64') },
  };
  vm.createContext(ctx);
  for (const f of ['kcl_bot.gs', 'Structure.gs']) vm.runInContext(readFileSync(new URL('./' + f, import.meta.url), 'utf8'), ctx);
  const tab = n => ss.getSheetByName(n);
  return { ctx, ss, tab, sheets, forms, triggers, store, log, values: n => tab(n).getDataRange().getDisplayValues() };
}

const person = (id, des, extra = {}) => Object.values({ employee_id: id, name: 'Test ' + id, phone: '910000000000', designation: des,
  department: 'TEST', shift_type: 'General', current_shift: 'General', weekly_off: '', night_eligible: 'N',
  reporting_manager: 'Test Head', active: 'Y', tab: '', updated_at: '', ...extra });
const CHECK = [['PPC', '2', 'Second task', 'Daily', 'All', 'Y', 'Y'], ['PPC', '1', 'First task', 'Daily', 'All', 'Y', 'Y'],
  ['Stores assistant', '1', 'Count stock', 'Weekly', 'All', 'N', 'Y']];

const boxes = f => f.items.filter(i => i.type === 'CHECKBOX');
const core = f => f.items.slice(0, f.items.findIndex(i => i.title === 'Did you do extra work?')).map(i => i.title); // before the optional part
const formsRow = (g, role) => { const [h, ...rs] = g.values('Forms'); const r = rs.find(x => x[h.indexOf('role')] === role); return r && Object.fromEntries(h.map((c, j) => [c, r[j]])); };
// A task row in the new Tasks tab: [task_id, checklist_id, order, task, frequency, shifts, mandatory, active]
const task = (id, cl, order, text, mandatory = 'N') => [id, cl, order, text, 'Daily', 'All', mandatory, 'Y'];

test('structure() builds every tab with headers, defaults and the Home tab', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  for (const n of ['Employees', 'AdminLog', 'Responses (before setup 2026-12-13)', 'Employees backup 2026-12-13 19:57']) g.ss.insertSheet(n);
  g.ctx.structure();
  for (const n of ['Employees', 'AdminLog', 'Responses (before setup 2026-12-13)', 'Employees backup 2026-12-13 19:57', 'Checklists (old, by designation)']) {
    assert.ok(g.tab(n)?.isSheetHidden(), n + ' kept, hidden');
  }
  assert.ok(!g.tab('People').isSheetHidden());
  for (const t of ['People', 'Roles', 'Checklists', 'Tasks', 'Assignments', 'Shifts', 'Holidays', 'Reminders', 'Managers', 'Submissions',
    'Responses', 'Messages', 'Users', 'Settings', 'Audit log', 'Forms', 'Home']) assert.ok(g.tab(t), t);
  assert.deepEqual(g.values('Shifts').slice(1).map(r => r.slice(0, 4)),
    [['General', '09:00', '17:30', ''], ['A', '06:00', '14:00', ''], ['B', '14:00', '22:00', ''], ['C', '22:00', '06:00', '']]);
  assert.deepEqual(g.values('Reminders').slice(1).map(r => r.slice(0, 3)),
    [['30', 'Before deadline', 'Employee'], ['15', 'Before deadline', 'Employee'], ['5', 'Before deadline', 'Employee'],
      ['10', 'After deadline', 'Employee + Manager']]);
  assert.deepEqual(g.values('Reminders').slice(1).map(r => r[4]), ['RM001', 'RM002', 'RM003', 'RM004']);
  assert.ok(g.log.includes('setFrozenRows') && g.log.includes('setDataValidation') && g.log.includes('setConditionalFormatRules'));
  const home = g.values('Home').map(r => r.join('|')).join('\n');
  assert.match(home, /Pilot people \(have a checklist\)\|1/);
  assert.match(home, /PPC\|=HYPERLINK\("https:\/\/forms\/FORM\d\/viewform","Open form"\)/);
});

test('migration: each old designation becomes a role + checklist + assignment; tasks get permanent IDs; people get role_id', () => {
  const g = load({ people: [person('E001', 'PPC'), person('E002', 'TRAINEE')], checklists: CHECK });
  g.ctx.structure();
  assert.deepEqual(g.values('Roles').slice(1), [['R001', 'PPC', 'Y'], ['R002', 'Stores assistant', 'Y']]);
  assert.deepEqual(g.values('Checklists').slice(1), [['CL001', 'PPC', 'Y'], ['CL002', 'Stores assistant', 'Y']]);
  assert.deepEqual(g.values('Assignments').slice(1), [['CL001', 'R001', 'Y'], ['CL002', 'R002', 'Y']]);
  assert.deepEqual(g.values('Tasks').slice(1).map(r => r.slice(0, 4)),
    [['T0001', 'CL001', '1', 'First task'], ['T0002', 'CL001', '2', 'Second task'], ['T0003', 'CL002', '1', 'Count stock']]);
  const ppl = g.values('People'), rid = ppl[0].indexOf('role_id');
  assert.deepEqual(ppl.slice(1).map(r => r[rid]), ['R001', ''], 'TRAINEE has no role');
  assert.equal(g.values('Checklists (old, by designation)').length, 4, 'old rows kept as they were');
  g.ctx.structure();
  assert.equal(g.values('Tasks').length, 4, 'rerun adds nothing');
  assert.equal(g.values('Roles').length, 3);
});

test('one form per role, one question per checklist, numbered across the form; prefilled link carries the id placeholder', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  assert.equal(g.forms.length, 2);
  const ppc = g.forms.find(f => f.title === 'KCL checklist: PPC');
  assert.deepEqual(core(ppc), ['Employee ID', 'PPC', 'Reason']);
  assert.deepEqual(plain(boxes(ppc)[0].choices), ['1. First task *', '2. Second task *']);
  assert.match(formsRow(g, 'PPC').prefill_url, /entry\.1=\{employee_id\}$/);
  assert.equal(formsRow(g, 'PPC').role_id, 'R001');
  assert.ok(g.tab('Form: PPC').isSheetHidden(), 'form response tab is renamed and hidden');

  // A second checklist on the same role: a second question before Reason, numbering continues; the same form is kept.
  g.tab('Checklists').appendRow(['CL003', 'Safety walk', 'Y']);
  g.tab('Tasks').appendRow(task('T0100', 'CL003', '1', 'Fire exits clear', 'Y'));
  g.tab('Assignments').appendRow(['CL003', 'R001', 'Y']);
  g.ctx.buildIfChanged();
  assert.equal(g.forms.length, 2, 'no new form');
  assert.deepEqual(core(ppc), ['Employee ID', 'PPC', 'Safety walk', 'Reason']);
  assert.deepEqual(plain(boxes(ppc)[1].choices), ['3. Fire exits clear *']);
  assert.deepEqual(g.values('E001 Test E001').slice(2, 5).map(r => r.slice(0, 2)), [['1', 'First task'], ['2', 'Second task'], ['3', 'Fire exits clear']]);

  // Taken off the role: its question goes (answers stay in the response tab); a renamed role renames the form.
  g.tab('Assignments').getRange(4, 3).setValue('N');
  g.tab('Roles').getRange(2, 2).setValue('Planning');
  g.ctx.buildIfChanged();
  assert.deepEqual(core(ppc), ['Employee ID', 'PPC', 'Reason']);
  assert.equal(ppc.title, 'KCL checklist: Planning');
  assert.equal(formsRow(g, 'Planning').form_id, ppc.id);
});

test('a form is rebuilt only when its tasks change, and keeps the same form; Rebuild now forces a check', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  assert.equal(g.ctx.buildIfChanged(), 'no change');
  g.tab('Tasks').appendRow(task('T0009', 'CL001', '3', 'Third task'));
  assert.match(g.ctx.buildIfChanged(), /^built/);
  assert.equal(g.forms.length, 2, 'no new form');
  assert.deepEqual(plain(boxes(g.forms.find(f => f.title === 'KCL checklist: PPC'))[0].choices),
    ['1. First task *', '2. Second task *', '3. Third task']);
  g.tab('Settings').appendRow(['build_now', '2026-12-14 10:00:00']);
  assert.match(g.ctx.buildIfChanged(), /^built/);
  assert.equal(g.ctx.buildIfChanged(), 'no change');
});

test('pilot only: no tab for people without a role, or inactive; Sunday off is labelled an assumption', () => {
  const g = load({ people: [person('E001', 'PPC'), person('E002', 'TRAINEE'), person('E003', 'PPC', { active: 'N' }),
    person('E004', 'PPC', { shift_type: 'Rotating', current_shift: 'C', weekly_off: 'Tue' })], checklists: CHECK });
  g.ctx.structure();
  assert.ok(g.tab('E001 Test E001') && g.tab('E004 Test E004'));
  assert.equal(g.tab('E002 Test E002'), null);
  assert.equal(g.tab('E003 Test E003'), null);
  const t = g.values('E001 Test E001');
  assert.match(t[0][0], /^Month \d{4}-\d{2}$/);
  assert.deepEqual(t[0].slice(1, 3), ['', ''], 'B1:C1 empty, so the month label in A1 shows in full');
  assert.match(t[0][3], /PPC  ·  General shift  ·  off Sun \(assumed\)$/);
  assert.match(g.values('E004 Test E004')[0][3], /Shift C  ·  off Tue$/);
  assert.deepEqual(t[1].slice(0, 4), ['No', 'Task', 'Freq', '1']);
  assert.deepEqual(t.slice(2, 4).map(r => r[1]), ['First task', 'Second task']);
  assert.equal(g.values('People')[1][11], 'E001 Test E001', 'tab name written back to People');
});

test('checklist change mid-month: new block on top, ticks carried, old block kept; deactivating hides the tab', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  g.tab('E001 Test E001').getRange(3, 4).setValue('✓'); // day 1, First task
  g.tab('Tasks').appendRow(task('T0009', 'CL001', '3', 'Third task'));
  g.ctx.buildIfChanged();
  const t = g.values('E001 Test E001');
  assert.match(t[0][0], /^Month \d{4}-\d{2}$/);
  assert.deepEqual(t.slice(2, 5).map(r => r[1]), ['First task', 'Second task', 'Third task']);
  assert.equal(t[2][3], '✓', 'tick carried over');
  assert.ok(t.some(r => /before checklist change/.test(r[0])), 'old block kept, relabelled');

  g.tab('People').getRange(2, 11).setValue('N');
  g.ctx.buildIfChanged();
  assert.ok(g.tab('E001 Test E001').isSheetHidden(), 'hidden, not deleted');
});

test('the form built for a designation before roles is reused by its role: same form, same link, old question renamed', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  const old = g.ctx.FormApp.create('KCL checklist: PPC');
  old.addTextItem().setTitle('Employee ID'); old.addCheckboxItem().setTitle('Tasks done'); old.addParagraphTextItem().setTitle('Reason');
  const forms = g.ss.insertSheet('Forms');
  forms.appendRow(['designation', 'form_id', 'fill_url', 'edit_url', 'prefill_url', 'tasks_hash', 'built_at']);
  forms.appendRow(['PPC', old.id, 'https://forms/' + old.id + '/viewform', '', 'https://old?e={employee_id}', 'x', '']);
  g.ctx.structure();
  assert.equal(g.forms.filter(f => f.title === 'KCL checklist: PPC').length, 1, 'no second PPC form');
  assert.deepEqual(core(old), ['Employee ID', 'PPC', 'Reason']);
  assert.equal(formsRow(g, 'PPC').form_id, old.id);
  assert.equal(formsRow(g, 'PPC').role_id, 'R001');
  assert.equal(g.values('Forms').length, 3, 'old row updated in place, plus the Stores assistant form');
});

test('quickBuild with nothing changed writes nothing: no cell, tab, form, question or trigger', () => {
  const g = load({ people: [person('E001', 'PPC'), person('E002', 'Stores assistant')], checklists: CHECK });
  g.ctx.structure();
  const state = () => JSON.stringify({ sheets: g.sheets.map(x => [x.getName(), x.isSheetHidden(), x.getDataRange().getDisplayValues()]),
    forms: g.forms.map(f => [f.title, f.items.map(i => [i.title, plain(i.choices)])]), triggers: g.triggers.length, props: g.store });
  g.ctx.quickBuild(); // the first run notes the reminder rules
  const before = state();
  g.ctx.quickBuild();
  g.ctx.quickBuild();
  assert.equal(state(), before);
});

test('reminder rules from before rule_id get IDs after the highest one; a rerun renumbers nothing', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  const r = g.ss.insertSheet('Reminders');
  r.appendRow(['minutes', 'when', 'send_to', 'active']);
  r.appendRow(['20', 'Before deadline', 'Employee', 'Y']);
  r.appendRow(['5', 'After deadline', 'Employee + manager', 'N']);
  g.ctx.structure();
  const ids = () => g.values('Reminders').slice(1).map(x => x[4]);
  assert.deepEqual(ids(), ['RM001', 'RM002']);
  r.appendRow(['45', 'Before deadline', 'Employee', 'Y', '', '']);
  g.ctx.structure();
  assert.deepEqual(ids(), ['RM001', 'RM002', 'RM003']);
});

// The copy's Reminders tab: 4 columns, Y/N dropdown on "active". The added rule_id/template columns inherit it.
const oldReminders = g => {
  const r = g.ss.insertSheet('Reminders');
  r.appendRow(['minutes', 'when', 'send_to', 'active']);
  r.appendRow(['20', 'Before deadline', 'Employee', 'Y']);
  r.appendRow(['5', 'After deadline', 'Employee + manager', 'N']);
  r.getRange(2, 4, 999, 1).setDataValidation(g.ctx.SpreadsheetApp.newDataValidation().requireValueInList(['Y', 'N']).build());
  return r;
};

test('a column added next to a Y/N dropdown does not keep it: rule IDs are written (the copy\'s structure() failure)', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  const r = oldReminders(g);
  g.ctx.structure();
  assert.deepEqual(g.values('Reminders').slice(1).map(x => x[4]), ['RM001', 'RM002']);
  assert.equal(r.dv[4].join(), 'Y,N', 'active keeps its dropdown');
  assert.equal(r.dv[5], null, 'rule_id has none');
});

test('rerunning structure() after it stopped halfway finishes the job and duplicates nothing', () => {
  const g = load({ people: [person('E001', 'PPC'), person('E002', 'PPC'), person('E003', 'Stores assistant')], checklists: CHECK });
  oldReminders(g);
  const real = g.ctx.numberReminders_;
  g.ctx.numberReminders_ = () => { throw new Error('The data you entered in cell E2 violates the data validation rules'); };
  assert.throws(() => g.ctx.structure(), /violates/);
  g.ctx.numberReminders_ = real;
  const count = () => ['Roles', 'Checklists', 'Tasks', 'Assignments'].map(t => g.values(t).length - 1).join();
  const before = count();
  assert.equal(before, '2,2,3,2');
  assert.equal(g.forms.length, 0, 'forms not built yet, like the copy');
  const ppl = g.tab('People'), rc = g.values('People')[0].indexOf('role_id') + 1;
  ppl.getRange(3, rc).setValue(''); // a person the stopped run did not reach
  g.ctx.structure();
  assert.equal(count(), before, 'no duplicate roles, checklists, tasks or assignments');
  assert.deepEqual(g.values('People').slice(1).map(x => x[rc - 1]), ['R001', 'R001', 'R002']);
  assert.deepEqual(g.values('Reminders').slice(1).map(x => x[4]), ['RM001', 'RM002']);
  assert.equal(g.forms.length, 2, 'one form per role, built once');
  g.ctx.structure();
  assert.equal(count(), before);
  assert.equal(g.forms.length, 2, 'a third run builds no new forms');
});

// A clock that moves only when we say: `ms` per call of the named build step (e.g. personTab_), else stands still.
const slowClock = (g, step, ms) => {
  const c = { now: 0, calls: 0 }, real = g.ctx[step];
  g.ctx.Date = class extends Date { static now() { return c.now; } };
  vm.runInContext('Date = this.Date', g.ctx);
  g.ctx[step] = (...a) => { c.calls++; const r = real(...a); c.now += ms; return r; };
  c.stop = () => { g.ctx.Date = Date; vm.runInContext('Date = this.Date', g.ctx); g.ctx[step] = real; };
  return c;
};

test('batches: stops near the time limit, saves its place, schedules one continuation, then finishes', () => {
  const people = Array.from({ length: 5 }, (_, i) => person('E00' + i, 'PPC'));
  const g = load({ people, checklists: CHECK });
  const clock = slowClock(g, 'personTab_', 100000); // tabs 0, 1, 2 fit in 4.5 min; tab 3 waits
  g.ctx.structure();
  assert.equal(g.store.BUILD_STEP, '3');
  assert.equal(g.triggers.filter(t => t.getHandlerFunction() === 'buildAll').length, 1);
  assert.equal(g.ctx.buildIfChanged(), 'already scheduled');
  clock.stop();
  assert.match(g.ctx.buildAll({ triggerUid: 'x' }), /^built 5 people/, 'a trigger passes an event object, not a start time');
  assert.equal(g.store.BUILD_STEP, undefined);
  assert.equal(g.triggers.length, 0);
  assert.equal(people.filter((_, i) => g.tab('E00' + i + ' Test E00' + i)).length, 5);
});

test('rerunning structure() adds nothing and keeps the old form-linked Responses tab', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  const old = g.ss.insertSheet('Responses'); old.formUrl = 'https://forms/OLD/viewform'; old.appendRow(['Timestamp', 'Employee ID']);
  g.ctx.structure();
  const before = g.sheets.map(s => s.getName()).sort();
  g.ctx.structure();
  assert.deepEqual(g.sheets.map(s => s.getName()).sort(), before);
  assert.ok(g.tab('Responses (old checklist form)'));
  assert.equal(g.values('Shifts').length, 5, 'defaults not added twice');
  assert.equal(g.forms.length, 2);
});

test('a shift-only task splits the role into one form per shift its people work; general tasks are on every form', () => {
  const rot = s => ({ shift_type: 'Rotating', current_shift: s });
  const g = load({ people: [person('E001', 'PPC', rot('A')), person('E002', 'PPC', rot('B')), person('E003', 'Stores assistant')], checklists: CHECK });
  g.ctx.structure();
  const ppcForm = g.values('Forms').find(r => r.includes('PPC'))[g.values('Forms')[0].indexOf('form_id')];
  assert.equal(g.forms.length, 2, 'only general tasks: one form per role');

  const T = g.values('Tasks'), h = T[0], row = T.findIndex(r => r[h.indexOf('task')] === 'Second task');
  g.tab('Tasks').getRange(row + 1, h.indexOf('shifts') + 1).setValue('B');
  assert.match(g.ctx.buildIfChanged(), /^built/);

  const [fh, ...fr] = g.values('Forms'), col = n => fh.indexOf(n);
  const ppc = fr.filter(r => r[col('role')] === 'PPC').map(r => [r[col('shift')], r[col('form_id')]]).sort();
  assert.deepEqual(ppc.map(x => x[0]), ['A', 'B']);
  assert.equal(ppc[0][1], ppcForm, 'shift A keeps the existing PPC form and link');
  assert.equal(g.forms.length, 3, 'one new form, for shift B');
  const choices = id => boxes(g.forms.find(f => f.getId() === id)).flatMap(b => b.choices);
  assert.deepEqual(choices(ppc[0][1]), ['1. First task *']);
  assert.deepEqual(choices(ppc[1][1]), ['1. First task *', '2. Second task *']);
  assert.equal(g.forms.find(f => f.getId() === ppc[1][1]).title, 'KCL checklist: PPC · shift B');
  const stores = fr.filter(r => r[col('role')] === 'Stores assistant');
  assert.deepEqual(stores.map(r => r[col('shift')]), [''], 'a role with only general tasks still has one form');
  // person tabs list only their own shift's tasks
  const tasksOn = id => { const v = g.values(id + ' Test ' + id), out = []; for (let r = 2; r < v.length && v[r][1] && v[r][1] !== 'Extra work'; r++) out.push(v[r][1]); return out; }; // the current (top) block
  assert.deepEqual([tasksOn('E001'), tasksOn('E002')], [['First task'], ['First task', 'Second task']]);
});

// ---------- optional part: extra work, rating, suggestion on every form ----------
const OPTIONAL_LAYOUT = ['Did you do extra work?', ...Array.from({ length: 10 }, (_, i) => i + 1).flatMap(n =>
  [`[page] Extra work ${n}`, `Extra work ${n}`, ...(n < 10 ? ['Add another?'] : [])]), '[page] Feedback (optional)', 'Rate us', 'Suggestions'];
const layout = f => f.items.map(i => (i.type === 'PAGE_BREAK' ? '[page] ' : '') + i.title);

test('every form ends with the optional part: branching, progress bar, thanks; a rebuild twice adds nothing', () => {
  const g = load({ people: [person('E001', 'PPC'), person('E002', 'Stores assistant')], checklists: CHECK });
  g.ctx.structure();
  for (const f of g.forms) {
    const l = layout(f);
    assert.deepEqual(l.slice(l.indexOf('Reason') + 1), OPTIONAL_LAYOUT, f.title);
    assert.deepEqual([f.progress, f.thanks], [true, 'Thank you. Your checklist is saved.']);
  }
  const ppc = g.forms.find(f => f.title === 'KCL checklist: PPC'), by = t => ppc.items.filter(i => i.title === t);
  assert.deepEqual(plain(by('Did you do extra work?')[0].choices), [{ v: 'Yes', to: 'Extra work 1' }, { v: 'No', to: 'Feedback (optional)' }]);
  assert.deepEqual(plain(by('Add another?')[0].choices), [{ v: 'Yes', to: 'Extra work 2' }, { v: 'No', to: 'Feedback (optional)' }]);
  assert.deepEqual(plain(by('Add another?')[8].choices)[0], { v: 'Yes', to: 'Extra work 10' });
  // blank answers: every Extra work break sends the section before it to Feedback
  assert.ok(ppc.items.filter(i => i.type === 'PAGE_BREAK' && /^Extra work/.test(i.title)).every(p => p.goTo === 'Feedback (optional)'));
  assert.equal(by('Rate us')[0].type, 'SCALE');

  const before = JSON.stringify(g.forms.map(layout)), ids = () => g.values('Forms').map(r => r[g.values('Forms')[0].indexOf('form_id')]);
  const idsBefore = ids();
  g.tab('Tasks').appendRow(task('T0009', 'CL001', '3', 'Third task')); // a checklist change rebuilds the PPC form
  assert.match(g.ctx.buildIfChanged(), /^built/);
  g.tab('Tasks').appendRow(task('T0010', 'CL001', '4', 'Fourth task'));
  assert.match(g.ctx.buildIfChanged(), /^built/);
  assert.equal(JSON.stringify(g.forms.map(layout)), before, 'same items, none added or deleted');
  assert.deepEqual(plain(boxes(ppc)[0].choices).slice(-1), ['4. Fourth task']);
  assert.deepEqual(ids(), idsBefore, 'same form IDs');
  assert.equal(g.forms.length, 2, 'no new form');
  assert.equal(formsRow(g, 'PPC').prefill_url, 'https://forms/' + ppc.id + '/viewform?entry.1={employee_id}', 'same prefill link');
});

test('a form built before the optional part gets it on the next build: same form ID, link and Employee ID entry', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  const ppc = g.forms.find(f => f.title === 'KCL checklist: PPC');
  const optionalStart = ppc.items.findIndex(i => i.title === 'Did you do extra work?');
  ppc.items.splice(optionalStart); // as the form was before this layout
  const [h, ...rows] = g.values('Forms'), r = rows.findIndex(x => x[h.indexOf('form_id')] === ppc.id);
  g.tab('Forms').getRange(r + 2, h.indexOf('tasks_hash') + 1).setValue('old layout');
  const link = formsRow(g, 'PPC').fill_url, idItem = ppc.items[0];
  g.ctx.structure();
  assert.equal(g.forms.filter(f => f.title === 'KCL checklist: PPC').length, 1);
  assert.equal(ppc.items[0], idItem, 'Employee ID item kept, so its prefill entry ID stays');
  assert.deepEqual(core(ppc), ['Employee ID', 'PPC', 'Reason'], 'task question kept, not deleted as a spare');
  assert.deepEqual(layout(ppc).slice(3), OPTIONAL_LAYOUT);
  assert.equal(formsRow(g, 'PPC').fill_url, link);
});

test('person tab: an Extra work row under the tasks; added in place to an older block; kept with its notes on a checklist change', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  const sh = g.tab('E001 Test E001');
  let t = g.values('E001 Test E001');
  assert.deepEqual(t.slice(2, 5).map(r => r.slice(1, 3)), [['First task', 'Daily'], ['Second task', 'Daily'], ['Extra work', 'count']]);
  assert.equal(t[5][1], '', 'spacer after the block');

  sh.grid.splice(4, 1); sh.notes.splice(4, 1); // an older block had no Extra work row: a build adds it back in place
  g.ctx.structure();
  t = g.values('E001 Test E001');
  assert.deepEqual(t.slice(2, 6).map(r => r[1]), ['First task', 'Second task', 'Extra work', ''], 'added in place, no new block');
  assert.ok(!t.some(r => /before checklist change/.test(r[0])));

  sh.getRange(5, 4 + 13).setValue('2'); sh.getRange(5, 4 + 13).setNote('Unloaded a truck\nFixed a printer'); // day 14
  sh.getRange(3, 4 + 13).setValue('✓');
  g.tab('Tasks').appendRow(task('T0009', 'CL001', '3', 'Third task'));
  g.ctx.buildIfChanged();
  t = g.values('E001 Test E001');
  assert.deepEqual(t.slice(2, 6).map(r => r[1]), ['First task', 'Second task', 'Third task', 'Extra work']);
  assert.deepEqual([t[2][16], t[5][16], sh.notes[5][16]], ['✓', '2', 'Unloaded a truck\nFixed a printer'], 'tick, count and note carried');
  assert.ok(t.some(r => /before checklist change/.test(r[0])), 'old block kept below');
  g.ctx.buildIfChanged();
  assert.equal(g.values('E001 Test E001').filter(r => r[1] === 'Extra work').length, 2, 'rebuild twice: no extra block, one row per block');
});

test('forms batch too: stops before the limit, continues later, and never rebuilds a form already done', () => {
  const g = load({ people: [person('E001', 'PPC'), person('E002', 'Stores assistant')], checklists: CHECK });
  const clock = slowClock(g, 'optionalPart_', 200000); // one form takes 200 s: the second must wait (3 min cut-off)
  assert.equal(g.ctx.structure(), 'continuing: forms not finished');
  assert.equal(g.forms.length, 1, 'only the first form built');
  assert.equal(g.store.BUILD_STEP, '0');
  assert.equal(g.triggers.filter(t => t.getHandlerFunction() === 'buildAll').length, 1, 'one continuation scheduled');
  assert.equal(g.tab('E001 Test E001'), null, 'no person tab yet');
  assert.equal(g.ctx.buildIfChanged(), 'already scheduled');

  // The clock starts when structure() starts: time spent styling tabs counts, so a late start builds no form.
  clock.calls = 0;
  assert.equal(g.ctx.buildAll(clock.now - 180001), 'continuing: forms not finished');
  assert.equal(clock.calls, 0, 'no form started past the 3-min cut-off');

  // The continuation (a trigger: event object) builds only the missing form, then the people.
  clock.now = 0;
  assert.equal(g.ctx.buildAll({ triggerUid: 'x' }), 'built 2 people, 2 forms');
  assert.equal(clock.calls, 1, 'the finished form is skipped, not rebuilt');
  assert.equal(g.forms.length, 2, 'no form made twice');
  assert.equal(g.store.BUILD_STEP, undefined);
  assert.equal(g.triggers.length, 0);
  assert.ok(g.tab('E001 Test E001') && g.tab('E002 Test E002'));
  for (const f of g.forms) assert.deepEqual(layout(f).slice(layout(f).indexOf('Reason') + 1), OPTIONAL_LAYOUT, f.title);
  clock.stop();
});

// The copy's "SCM Executive External" form: a run stopped between addPageBreakItem() and setTitle() left an empty,
// untitled section; the next run added "Extra work 3" after it. Its Forms row already carries the current hash.
test('an empty untitled section left by a stopped run is removed on the next build, routing intact, even with nothing changed', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  const ppc = g.forms.find(f => f.title === 'KCL checklist: PPC'), id = ppc.id, link = formsRow(g, 'PPC').fill_url;
  const at = ppc.items.findIndex(i => i.type === 'PAGE_BREAK' && i.title === 'Extra work 3');
  ppc.addPageBreakItem(); ppc.moveItem(ppc.items.length - 1, at); // untitled, between Extra work 2 and Extra work 3
  assert.equal(layout(ppc)[at], '[page] ');
  const hash = formsRow(g, 'PPC').tasks_hash;

  assert.equal(g.ctx.buildIfChanged(), 'no change', 'inputs unchanged');
  g.ctx.structure();
  assert.deepEqual(layout(ppc).slice(layout(ppc).indexOf('Reason') + 1), OPTIONAL_LAYOUT, 'untitled section gone, nothing added');
  const by = t => ppc.items.filter(i => i.title === t);
  assert.deepEqual(plain(by('Add another?')[1].choices), [{ v: 'Yes', to: 'Extra work 3' }, { v: 'No', to: 'Feedback (optional)' }]);
  assert.ok(ppc.items.filter(i => i.type === 'PAGE_BREAK' && /^Extra work/.test(i.title)).every(p => p.goTo === 'Feedback (optional)'));
  assert.deepEqual([ppc.id, formsRow(g, 'PPC').fill_url, formsRow(g, 'PPC').tasks_hash, g.forms.length], [id, link, hash, 2]);
});

test('a question left untitled by a stopped run is reused, not duplicated', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.structure();
  const ppc = g.forms.find(f => f.title === 'KCL checklist: PPC');
  ppc.items.splice(ppc.items.findIndex(i => i.type === 'PAGE_BREAK' && i.title === 'Extra work 3') + 1); // stopped after this
  const orphan = ppc.addTextItem(); // ...in addTextItem().setTitle('Extra work 3')
  g.ctx.buildAll();
  assert.deepEqual(layout(ppc).slice(layout(ppc).indexOf('Reason') + 1), OPTIONAL_LAYOUT);
  assert.equal(orphan.title, 'Extra work 3', 'the untitled question became Extra work 3');
  assert.ok(ppc.items.includes(orphan));
});

test('a copy gets its own styled Employee_Feedback tab; it never opens the KCL Feedback sheet', () => {
  const g = load({ people: [person('E001', 'PPC')], checklists: CHECK });
  g.ctx.SpreadsheetApp.openById = () => { throw new Error('a copy must not open the KCL Feedback sheet'); };
  g.ctx.structure();
  assert.deepEqual(g.values('Employee_Feedback'), [['Timestamp', 'Employee ID', 'Other work', 'Rating', 'Suggestion']]);
  assert.ok(['setFrozenRows', 'applyRowBanding', 'setWrap'].every(m => g.log.includes(m)));
});
