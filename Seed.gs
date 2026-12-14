/**
 * One-time seed from the client CSVs, plus the Setup Gaps report.
 *
 * Upload data/employees.csv, checklists.csv, managers.csv and shifts.csv to one
 * Drive folder and put that folder's id in Script Property SEED_FOLDER_ID.
 *
 * Re-running is safe: it replaces Shifts, Employees, Managers, Checklists and
 * Setup Gaps, adds missing Config keys, and never touches Submissions or logs.
 */

var SEED_FILES = [
  { file: 'shifts.csv', tab: TAB.SHIFTS },
  { file: 'employees.csv', tab: TAB.EMPLOYEES },
  { file: 'managers.csv', tab: TAB.MANAGERS },
  { file: 'checklists.csv', tab: TAB.CHECKLISTS }
];

function seedFromCsv() {
  var folder = DriveApp.getFolderById(requiredProp_('SEED_FOLDER_ID'));
  createAllTabs();
  // Parse everything first, so a bad file leaves the sheet untouched.
  var parsed = SEED_FILES.map(function (s) { return { tab: s.tab, rows: readCsv_(folder, s.file, requiredHeaders_(s.tab)) }; });
  parsed.forEach(function (p) {
    var rows = p.tab === TAB.EMPLOYEES ? p.rows.map(normalizeEmployee_) : p.rows;
    replaceTab_(p.tab, rows);
  });
  seedConfig_();
  buildSetupGaps();
  configCache_ = null;
  logTrigger_('seedFromCsv', '', parsed.map(function (p) { return p.tab + ': ' + p.rows.length; }).join(', '));
}

function createAllTabs() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(HEADERS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    // Add any schema column the tab lacks (e.g. pin_hash) at the end; never reorder the client's columns.
    var have = sh.getRange(1, 1).getDisplayValue() ? headerOf_(sh) : [];
    var add = HEADERS[name].filter(function (h) { return have.indexOf(h) < 0; });
    if (add.length) sh.getRange(1, have.length + 1, 1, add.length).setValues([add]);
    // Plain text everywhere: keeps "06:30", "2026-12-14" and 12-digit numbers exactly as written.
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@');
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
}

function requiredHeaders_(tab) {
  var optional = OPTIONAL_HEADERS[tab] || [];
  return HEADERS[tab].filter(function (h) { return optional.indexOf(h) < 0; });
}

function readCsv_(folder, fileName, requiredHeaders) {
  var files = folder.getFilesByName(fileName);
  if (!files.hasNext()) throw new Error(fileName + ' not found in the SEED_FOLDER_ID folder');
  var text = files.next().getBlob().getDataAsString('UTF-8').replace(/^﻿/, '');
  var rows = Utilities.parseCsv(text);
  if (!rows.length) throw new Error(fileName + ' is empty');
  var head = rows[0].map(function (h) { return String(h).trim(); });
  var missing = requiredHeaders.filter(function (h) { return head.indexOf(h) < 0; });
  if (missing.length) throw new Error(fileName + ' is missing columns: ' + missing.join(', '));
  return rows.slice(1)
    .filter(function (r) { return r.join('').trim(); })
    .map(function (r) {
      var o = {};
      head.forEach(function (h, i) { o[h] = String(r[i] === undefined ? '' : r[i]).trim(); });
      return o;
    });
}

/** Digits-only number; a blank id gets a stable temporary id (listed in Setup Gaps). */
function normalizeEmployee_(e) {
  var o = {};
  Object.keys(e).forEach(function (k) { o[k] = e[k]; });
  o.whatsapp = String(e.whatsapp || '').replace(/\D/g, '');
  if (!o.employee_id) o.employee_id = 'TEMP-' + String(e.name).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return o;
}

function replaceTab_(name, rows) {
  var sh = sheet_(name);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getMaxColumns()).clearContent();
  appendRows_(name, rows);
}

function seedConfig_() {
  var have = {};
  readTable_(TAB.CONFIG).forEach(function (r) { have[r.key] = true; });
  appendRows_(TAB.CONFIG, CONFIG_DEFAULTS
    .filter(function (d) { return !have[d[0]]; })
    .map(function (d) { return { key: d[0], value: d[1], notes: d[2] }; }));
}

/** Regenerates the Setup Gaps tab from the current sheet data. */
function buildSetupGaps() {
  var employees = readTable_(TAB.EMPLOYEES).filter(function (e) { return isYes_(e.active); });
  var checklists = readTable_(TAB.CHECKLISTS);
  var managers = readTable_(TAB.MANAGERS);
  var gaps = [];
  var add = function (category, item, count, detail) { gaps.push({ category: category, item: item, count: count, detail: detail }); };

  var withList = {};
  checklists.forEach(function (c) { withList[normText_(c.designation)] = true; });
  groupBy_(employees.filter(function (e) { return !withList[normText_(e.designation)]; }), 'designation').forEach(function (g) {
    add('Designation without task list', g.key, g.items.length, 'Gets the generic 5-task checklist. ' + names_(g.items));
  });

  employees.forEach(function (e) {
    if (!e.whatsapp) add('Blank WhatsApp number', e.name + ' (' + e.employee_id + ')', 1, 'Skipped when sending.');
    else if (!WA_PHONE_RE.test(e.whatsapp)) add('Invalid WhatsApp number', e.name + ' (' + e.employee_id + ')', 1, '"' + e.whatsapp + '" is not 91 + 10 digits. Skipped when sending.');
    if (/^TEMP-/.test(e.employee_id)) add('Missing employee_id', e.name, 1, 'Temporary id ' + e.employee_id + ' assigned. Replace with the real id before go-live.');
  });

  groupBy_(employees.filter(isShiftFallback_), 'department').forEach(function (g) {
    add('Rotating without current_shift', g.key, g.items.length, 'Treated as General shift until current_shift is A, B or C. ' + names_(g.items));
  });

  var unresolved = employees.filter(function (e) { return !resolveManager_(e.reporting_manager, e, managers, employees); });
  groupBy_(unresolved, 'reporting_manager').forEach(function (g) {
    add('Reporting manager not matched', g.key || '(blank)', g.items.length,
      'Matches no Managers name/role and no single employee name/designation. Overdue copies to this manager are not sent.');
  });

  var noOff = employees.filter(function (e) { return !e.weekly_off; }).length;
  if (noOff) add('Weekly off not set', 'weekly_off', noOff, 'Treated as no weekly off; reminders go out every shift day.');

  groupBy_(checklists.filter(function (c) { return KNOWN_FREQUENCIES.indexOf(normText_(c.frequency)) < 0; }), 'frequency').forEach(function (g) {
    add('Unknown task frequency', g.key || '(blank)', g.items.length, 'Treated as Daily.');
  });

  readTable_(TAB.SHIFTS).forEach(function (s) {
    add('Shift times are placeholders', s.shift, 1, 'Deadline ' + s.deadline + ', reminder ' + s.reminder_at + ', follow-up ' + s.followup_at + ' — pending client confirmation.');
  });

  replaceTab_(TAB.SETUP_GAPS, gaps);
  return gaps.length;
}

function groupBy_(rows, field) {
  var map = {}, order = [];
  rows.forEach(function (r) {
    var k = r[field] || '';
    if (!map[k]) { map[k] = []; order.push(k); }
    map[k].push(r);
  });
  return order.map(function (k) { return { key: k, items: map[k] }; });
}

function names_(emps) { return 'Employees: ' + emps.map(function (e) { return e.name; }).join(', '); }
