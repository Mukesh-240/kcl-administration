// KCL sheet structure: tabs, styling, Home, one form per role (one question per checklist), one tab per pilot employee.
// Lives in the sheet's bound Apps Script project next to kcl_bot.gs (shares TZ, fmt, cellText).
// Run structure() once by hand. After that buildIfChanged() rebuilds only when People, Roles, Checklists, Tasks,
// Assignments, Shifts, Holidays or Settings.build_now change (kcl_bot's quickBuild() checks every 5 minutes), in
// batches under the 6-minute limit.
// Never deletes a row, a tab, a form or a response. Replaced things are renamed or hidden.

const SERVICE_ACCOUNT = 'kcl-dashboard@kcl-checklist.iam.gserviceaccount.com';
const FEEDBACK_SHEET_ID = '1cbmAM0BloYGQ6UNk3PERJru5hAzWQqcP3a2gQ_QPqcw';
const LIVE_SHEET_ID = '1RssSV2BLruXRn22SWFZKxruui3bLJZYrqh1zlnhFjjQ'; // the feedback sheet belongs to this one: a copy leaves it alone
const DASHBOARD_URL = 'https://kcl-administration.netlify.app';
const BATCH_MS = 270000; // stop at 4.5 min and continue in a new run (Apps Script stops at 6)
// ponytail: start no new form after 3 min, leaving 3 for the slowest one (a first build of the optional part).
// A form that still overruns is finished by the next build: see buildForms_ and optionalPart_.
const FORMS_MS = 180000;
const YN = ['Y', 'N'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FREQ = ['Daily', 'Per shift', 'Weekly', 'Monthly'];
const OLD_CHECKLISTS = 'Checklists (old, by designation)'; // before roles: one task list per designation
// The optional part at the end of every checklist form. Bump FORM_LAYOUT when it changes: every form rebuilds once.
const FORM_LAYOUT = 2;
const EXTRA_MAX = 10, EXTRA_Q = 'Did you do extra work?', MORE_Q = 'Add another?', FEEDBACK_PAGE = 'Feedback (optional)',
  RATE_Q = 'Rate us', SUGGEST_Q = 'Suggestions', EXTRA_ROW = 'Extra work';
const extraTitle_ = n => 'Extra work ' + n;
/** Response-tab columns of the optional part: never task answers. */
const isOptionalCol_ = h => [EXTRA_Q, MORE_Q, RATE_Q, SUGGEST_Q].indexOf(h) >= 0 || /^Extra work \d+$/.test(h);
const FEEDBACK_COLS = ['Timestamp', 'Employee ID', 'Other work', 'Rating', 'Suggestion']; // Employee_Feedback, as Setup.gs made it

// Column order is the contract with kcl_bot.gs and the dashboard. `system` columns are protected.
const TABS = {
  People: { cols: ['employee_id', 'name', 'phone', 'designation', 'department', 'shift_type', 'current_shift',
    'weekly_off', 'night_eligible', 'reporting_manager', 'active', 'tab', 'updated_at', 'role_id'],
    system: ['tab', 'updated_at'], text: ['employee_id', 'phone'],
    lists: { shift_type: ['General', 'Rotating'], current_shift: ['General', 'A', 'B', 'C'], weekly_off: DAYS,
      night_eligible: YN, active: YN },
    ranges: { reporting_manager: 'Managers!A2:A' } },
  // Roles hold checklists through Assignments. IDs are permanent and written by the panel; never edit them.
  Roles: { cols: ['role_id', 'name', 'active'], system: ['role_id'], lists: { active: YN } },
  Checklists: { cols: ['checklist_id', 'name', 'active'], system: ['checklist_id'], lists: { active: YN } },
  Tasks: { cols: ['task_id', 'checklist_id', 'order', 'task', 'frequency', 'shifts', 'mandatory', 'active'],
    system: ['task_id', 'checklist_id'], lists: { frequency: FREQ, mandatory: YN, active: YN } },
  Assignments: { cols: ['checklist_id', 'role_id', 'active'], system: ['checklist_id', 'role_id'], lists: { active: YN } },
  Shifts: { cols: ['shift', 'start', 'end', 'deadline', 'working_days', 'active'], text: ['start', 'end', 'deadline'],
    lists: { active: YN },
    // Blank deadline = shift end. C runs overnight. Times are text HH:mm so Sheets never turns them into dates.
    defaults: [['General', '09:00', '17:30', '', 'Mon-Sat', 'Y'], ['A', '06:00', '14:00', '', 'Mon-Sat', 'Y'],
      ['B', '14:00', '22:00', '', 'Mon-Sat', 'Y'], ['C', '22:00', '06:00', '', 'Mon-Sat', 'Y']] },
  Holidays: { cols: ['date', 'name', 'active'], dates: ['date'], lists: { active: YN } }, // switched off, never deleted
  // Edited in the Admin Panel. send_to: Employee, Manager and/or MD joined by " + ". template blank = Settings template_*.
  Reminders: { cols: ['minutes', 'when', 'send_to', 'active', 'rule_id', 'template'], system: ['rule_id'],
    lists: { when: ['Before deadline', 'After deadline'], active: YN },
    defaults: [[30, 'Before deadline', 'Employee', 'Y', 'RM001', ''], [15, 'Before deadline', 'Employee', 'Y', 'RM002', ''],
      [5, 'Before deadline', 'Employee', 'Y', 'RM003', ''], [10, 'After deadline', 'Employee + Manager', 'Y', 'RM004', '']] },
  Managers: { cols: ['title', 'login_email', 'phone', 'gets_summary', 'summary_shifts', 'active'], text: ['phone'],
    lists: { gets_summary: YN, active: YN } },
  Submissions: { cols: ['employee_id', 'date', 'shift', 'tasks_done', 'tasks_total', 'submitted_at', 'source', 'status'],
    text: ['employee_id', 'date', 'submitted_at'], locked: true,
    status: { status: { 'On time': '#d9ead3', 'Late': '#fff2cc', 'Not submitted': '#f4cccc' } } },
  Responses: { cols: ['timestamp', 'employee_id', 'designation', 'shift_date', 'tasks_done', 'tasks_total',
    'tasks_missed', 'reason', 'form', 'tasks_ticked'], text: ['employee_id', 'shift_date'], locked: true },
  Messages: { cols: ['timestamp', 'employee_id', 'type', 'message', 'delivery_status', 'to', 'template', 'params', 'wamid', 'rule_id'], locked: true,
    status: { delivery_status: { failed: '#f4cccc', 'dry run': '#efefef' } } },
  Users: { cols: ['email', 'role', 'manager_id', 'failed_logins', 'locked_until', 'active'], locked: true },
  Settings: { cols: ['key', 'value'] },
  'Audit log': { cols: ['timestamp', 'email', 'action', 'target', 'field', 'old_value', 'new_value', 'reason'], locked: true },
  // shift: blank = the role's only form (all its tasks are for every shift); else the form for that shift.
  Forms: { cols: ['role_id', 'role', 'form_id', 'fill_url', 'edit_url', 'prefill_url', 'tasks_hash', 'built_at', 'shift'], locked: true },
};
const WIDTH = { name: 220, task: 460, message: 380, reason: 300, tasks_missed: 300, designation: 190,
  reporting_manager: 180, login_email: 220, email: 220, old_value: 220, new_value: 220,
  fill_url: 240, edit_url: 240, prefill_url: 240, value: 220, title: 190 };

/** Run by hand once (and again after any change to this file). Safe to rerun. */
function structure() {
  const t0 = Date.now(), ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(TZ);
  retireOldTabs_(ss);
  const legacy = moveOldChecklists_(ss);
  // Every tab first: People's reporting_manager dropdown reads Managers!A2:A, which must exist before it is styled.
  const tabs = Object.keys(TABS).map(name => ensureTab_(ss, name, TABS[name]));
  tabs.forEach((sh, i) => styleTab_(sh, TABS[Object.keys(TABS)[i]]));
  styleFeedback_();
  migrateChecklists_(legacy);
  linkPeopleToRoles_();
  numberReminders_();
  PropertiesService.getScriptProperties().deleteProperty('BUILD_HASH');
  return buildAll(t0); // the time limit counts from the start of this run, styling included
}

/** Old single-form layout: its "Responses" tab is form-linked. Keep it, renamed; never delete. */
function retireOldTabs_(ss) {
  const old = ss.getSheetByName('Responses');
  if (old && old.getFormUrl()) old.setName('Responses (old checklist form)');
  // Old layout, kept but hidden. Nothing reads them: the dashboard and the bot use the tabs in TABS only.
  ss.getSheets().filter(sh => /^(Employees|AdminLog|Responses \(old checklist form\)|Responses \(before .*\)|Employees backup .*|Checklists \(old, by designation\))$/.test(sh.getName()))
    .forEach(sh => { if (!sh.isSheetHidden()) sh.hideSheet(); });
}

/**
 * Old layout: Checklists held designation, task_no, task... Renamed (never deleted) so the new Checklists tab can be made.
 * Returns its rows for migrateChecklists_(), or the rows of an earlier renamed copy, or [].
 */
function moveOldChecklists_(ss) {
  const cur = ss.getSheetByName('Checklists');
  if (cur && cur.getLastColumn() && header_(cur).indexOf('designation') >= 0 && !ss.getSheetByName(OLD_CHECKLISTS)) {
    cur.setName(OLD_CHECKLISTS);
    cur.hideSheet();
  }
  return rows_(OLD_CHECKLISTS);
}

/**
 * Each old designation becomes a role and a checklist of the same name, assigned to it; tasks keep their order and get
 * permanent IDs. Runs only while Tasks is empty, so a rerun (or a later edit in the panel) is never overwritten.
 * People get role_id where their designation matches. Same rules as fromDesignations() in lib/checklists.ts.
 */
function migrateChecklists_(legacy) {
  if (!legacy.length || rows_('Tasks').length) return 'nothing to migrate';
  const ss = SpreadsheetApp.getActive(), roles = rows_('Roles'), add = { Roles: [], Checklists: [], Tasks: [], Assignments: [] };
  const id = (prefix, n, w) => prefix + String(n).padStart(w, '0');
  const maxId = (list, col, prefix) => Math.max(0, ...list.map(r => Number((String(r[col]).match(new RegExp('^' + prefix + '(\\d+)$')) || [])[1] || 0)));
  let nr = maxId(roles, 'role_id', 'R'), nc = maxId(rows_('Checklists'), 'checklist_id', 'CL'), nt = 0;
  const names = [];
  legacy.filter(t => t.designation && t.task).forEach(t => { if (!names.some(n => keyOf(n) === keyOf(t.designation))) names.push(t.designation); });
  names.forEach(name => {
    let role = roles.concat(add.Roles.map(r => ({ role_id: r[0], name: r[1] }))).filter(r => keyOf(r.name) === keyOf(name))[0];
    if (!role) { role = { role_id: id('R', ++nr, 3), name: name }; add.Roles.push([role.role_id, name, 'Y']); }
    const cl = id('CL', ++nc, 3);
    add.Checklists.push([cl, name, 'Y']);
    add.Assignments.push([cl, role.role_id, 'Y']);
    legacy.filter(t => keyOf(t.designation) === keyOf(name) && t.task)
      .sort((a, b) => Number(a.task_no) - Number(b.task_no))
      .forEach((t, i) => add.Tasks.push([id('T', ++nt, 4), cl, i + 1, t.task, t.frequency, t.shifts || 'All', t.mandatory, yes(t.active) ? 'Y' : 'N']));
  });
  Object.keys(add).forEach(tab => appendByHeader_(ss.getSheetByName(tab), TABS[tab].cols, add[tab]));
  return 'migrated ' + add.Tasks.length + ' tasks into ' + add.Checklists.length + ' checklists';
}

/**
 * People with no role_id get the role their designation names. Runs on every structure(), so a run that stopped halfway
 * is finished by the next one. Only fills blanks: a role chosen in the panel is never changed.
 */
function linkPeopleToRoles_() {
  const ppl = SpreadsheetApp.getActive().getSheetByName('People'), col = header_(ppl).indexOf('role_id') + 1;
  const roles = rows_('Roles');
  rows_('People').forEach(p => {
    const r = roles.filter(x => keyOf(x.name) === keyOf(p.designation))[0];
    if (r && !p.role_id) ppl.getRange(p._row, col).setValue(r.role_id);
  });
}

/** Reminder rules made before rule_id existed get one (RM001...), so the panel can address them. Never renumbers. */
function numberReminders_() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Reminders'), col = header_(sh).indexOf('rule_id') + 1;
  const rules = rows_('Reminders');
  let n = Math.max(0, ...rules.map(r => Number((String(r.rule_id).match(/^RM(\d+)$/) || [])[1] || 0)));
  rules.filter(r => !r.rule_id && (r.minutes || r.when)).forEach(r => sh.getRange(r._row, col).setValue('RM' + String(++n).padStart(3, '0')));
}

/** Appends rows given in `cols` order, placing each value under its header (the sheet may have extra or moved columns). */
function appendByHeader_(sh, cols, rows) {
  if (!rows.length) return;
  const head = header_(sh);
  const out = rows.map(r => head.map(h => { const i = cols.indexOf(h); return i < 0 ? '' : r[i]; }));
  sh.getRange(sh.getLastRow() + 1, 1, out.length, head.length).setValues(out);
}

function ensureTab_(ss, name, spec) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  const width = sh.getLastColumn();
  const have = width ? sh.getRange(1, 1, 1, width).getDisplayValues()[0].map(h => h.trim()) : [];
  const add = spec.cols.filter(c => have.indexOf(c) < 0);
  if (add.length) sh.getRange(1, have.length + 1, 1, add.length).setValues([add]);
  if (spec.defaults && sh.getLastRow() < 2) sh.getRange(2, 1, spec.defaults.length, spec.defaults[0].length).setValues(spec.defaults);
  return sh;
}

function header_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(h => h.trim());
}

function styleTab_(sh, spec) {
  const head = header_(sh), rows = sh.getMaxRows() - 1;
  const col = name => head.indexOf(name) + 1;
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setFontColor('#ffffff').setBackground('#1f3864').setWrap(true);
  head.forEach((h, i) => sh.setColumnWidth(i + 1, WIDTH[h] || 110));
  if (sh.getMaxColumns() > head.length) sh.deleteColumns(head.length + 1, sh.getMaxColumns() - head.length); // empty grid only
  if (!sh.getBandings().length) sh.getRange(1, 1, sh.getMaxRows(), head.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false);
  // A column added next to a dropdown column can inherit its dropdown (the copy's Reminders tab: rule_id got Y/N and
  // RM001 was refused). Our columns carry only the rules below, so clear them first. Columns not in the spec are left alone.
  spec.cols.forEach(c => sh.getRange(2, col(c), rows, 1).clearDataValidations());
  (spec.text || []).forEach(c => sh.getRange(2, col(c), rows, 1).setNumberFormat('@'));
  (spec.dates || []).forEach(c => sh.getRange(2, col(c), rows, 1).setNumberFormat('yyyy-mm-dd')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build()));
  Object.keys(spec.lists || {}).forEach(c => sh.getRange(2, col(c), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(spec.lists[c], true).setAllowInvalid(false).build()));
  Object.keys(spec.ranges || {}).forEach(c => sh.getRange(2, col(c), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(sh.getParent().getRange(spec.ranges[c]), true).setAllowInvalid(false).build()));

  const rules = [];
  Object.keys(spec.status || {}).forEach(c => Object.keys(spec.status[c]).forEach(v => rules.push(
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(v).setBackground(spec.status[c][v])
      .setRanges([sh.getRange(2, col(c), rows, 1)]).build())));
  if (col('active')) {
    const letter = String.fromCharCode(64 + col('active')); // ponytail: A-Z only; every tab here has < 26 columns
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + letter + '2="N"')
      .setFontColor('#999999').setRanges([sh.getRange(2, 1, rows, head.length)]).build());
  }
  sh.setConditionalFormatRules(rules);

  // Protections are rebuilt each run: ours carry the description 'kcl-system'.
  sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).concat(sh.getProtections(SpreadsheetApp.ProtectionType.RANGE))
    .filter(p => p.getDescription() === 'kcl-system').forEach(p => p.remove());
  if (spec.locked) lock_(sh.protect());
  (spec.system || []).forEach(c => lock_(sh.getRange(1, col(c), sh.getMaxRows(), 1).protect()));
  lock_(sh.getRange(1, 1, 1, head.length).protect()); // header names are the contract
}

/** Only the sheet owner and the dashboard's service account may edit. */
function lock_(p) {
  p.setDescription('kcl-system');
  p.removeEditors(p.getEditors());
  if (p.canDomainEdit()) p.setDomainEdit(false);
  p.addEditor(SERVICE_ACCOUNT);
}

/** The live sheet styles the KCL Feedback sheet's tabs; a copy styles its own Employee_Feedback tab (made if missing). */
function styleFeedback_() {
  const ss = SpreadsheetApp.getActive();
  if (ss.getId() === LIVE_SHEET_ID) SpreadsheetApp.openById(FEEDBACK_SHEET_ID).getSheets().forEach(styleFeedbackTab_);
  else feedbackTab_(ss);
}

function styleFeedbackTab_(sh) {
  if (!sh.getLastColumn()) return;
  const head = header_(sh);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setFontColor('#ffffff').setBackground('#1f3864').setWrap(true);
  head.forEach((h, i) => sh.setColumnWidth(i + 1, /what|change|missing|work|suggestion/i.test(h) ? 300 : 140));
  sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), head.length).setWrap(true).setVerticalAlignment('top');
  if (!sh.getBandings().length) sh.getRange(1, 1, sh.getMaxRows(), head.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false);
}

/** Where form feedback goes: the KCL Feedback sheet for the live sheet; a copy's own tab, so a copy never touches it. */
function feedbackTab_(ss) {
  if (ss.getId() === LIVE_SHEET_ID) {
    const sh = SpreadsheetApp.openById(FEEDBACK_SHEET_ID).getSheetByName('Employee_Feedback');
    if (!sh) throw new Error('the KCL Feedback sheet has no Employee_Feedback tab');
    return sh;
  }
  let sh = ss.getSheetByName('Employee_Feedback');
  if (!sh) {
    sh = ss.insertSheet('Employee_Feedback');
    sh.appendRow(FEEDBACK_COLS);
    styleFeedbackTab_(sh);
  }
  return sh;
}

// ---------- read ----------
function rows_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const [head, ...rows] = sh.getDataRange().getDisplayValues();
  return rows.map((r, i) => Object.assign({ _row: i + 2 }, Object.fromEntries(head.map((h, j) => [h.trim(), String(r[j]).trim()]))));
}
const keyOf = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const yes = v => String(v).trim().toUpperCase() !== 'N';

/**
 * Active role_id -> { role, sections: [{ checklist, tasks }], tasks }. Sections follow the Checklists tab order; tasks
 * are in `order` and numbered (t.no) 1..n across the whole form. A checklist with no active task is left out.
 * Same rules as roleLists() in the dashboard's lib/checklists.ts; keep the two in step.
 */
function roleLists_() {
  const on = r => yes(r.active);
  const assigned = rows_('Assignments').filter(on), lists = rows_('Checklists').filter(c => c.checklist_id && on(c));
  const tasks = rows_('Tasks').filter(t => t.task && on(t))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || a._row - b._row);
  const out = {};
  rows_('Roles').filter(r => r.role_id && on(r)).forEach(role => {
    const ids = assigned.filter(a => a.role_id === role.role_id).map(a => a.checklist_id);
    let n = 0;
    const sections = lists.filter(c => ids.indexOf(c.checklist_id) >= 0)
      .map(c => ({ checklist: c, tasks: tasks.filter(t => t.checklist_id === c.checklist_id).map(t => Object.assign({}, t, { no: ++n })) }))
      .filter(x => x.tasks.length);
    out[role.role_id] = { role: role, sections: sections, tasks: [].concat.apply([], sections.map(x => x.tasks)) };
  });
  return out;
}

/** A person's role: by role_id, else by name = designation (rows from before roles). */
function roleFor_(p, roles) {
  return (p.role_id && roles.filter(r => r.role_id === p.role_id)[0]) ||
    roles.filter(r => keyOf(r.name) && keyOf(r.name) === keyOf(p.designation))[0] || null;
}

/** The shift a person works: current_shift when Rotating, else General. Same rule as the dashboard's lib/people.ts. */
const personShift_ = p => (keyOf(p.shift_type) === 'rotating' ? p.current_shift : 'General');
/** True when some task of the role is for particular shifts only; then the role gets one form per shift. */
const splitsByShift_ = list => list.tasks.some(t => !coversShift_(t.shifts, '\u0000'));
/** The form a person fills: '' = the role's only form, else their shift's. */
const formShift_ = (list, p) => (splitsByShift_(list) ? personShift_(p) : '');

/**
 * A role's form for one shift: only tasks for that shift (blank or "All" = a general task, on every shift's form),
 * renumbered 1..n. shift '' = the whole role list. Same rules as shiftList() in the dashboard's lib/checklists.ts.
 */
function shiftList_(list, shift) {
  if (!shift) return Object.assign({ shift: '' }, list);
  let n = 0;
  const sections = list.sections.map(s => ({ checklist: s.checklist,
    tasks: s.tasks.filter(t => coversShift_(t.shifts, shift)).map(t => Object.assign({}, t, { no: ++n })) })).filter(s => s.tasks.length);
  return { role: list.role, shift: shift, sections: sections, tasks: [].concat.apply([], sections.map(s => s.tasks)) };
}

/** The person's form (their role's list for their shift) if they are a pilot: active, with tasks for that shift. Else null. */
function listFor_(p, lists, roles) {
  const role = roleFor_(p, roles), list = role && lists[role.role_id];
  if (!p.employee_id || !yes(p.active) || !list) return null;
  const mine = shiftList_(list, formShift_(list, p));
  return mine.tasks.length ? mine : null;
}

/**
 * Every form to build: a role with only general tasks gets one ('' shift), even with nobody in it yet. A role with
 * shift-only tasks gets one per shift its active people work. Keyed role_id + '|' + shift key.
 */
function formLists_(lists, people, roles) {
  const out = {};
  Object.keys(lists).forEach(id => { if (lists[id].tasks.length && !splitsByShift_(lists[id])) out[id + '|'] = shiftList_(lists[id], ''); });
  people.forEach(p => {
    const mine = listFor_(p, lists, roles);
    if (mine && mine.shift) out[mine.role.role_id + '|' + keyOf(mine.shift)] = mine;
  });
  return out;
}

// ---------- build (batched) ----------
function hash_(v) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(v)));
}
function inputsHash_() {
  const buildNow = rows_('Settings').filter(r => keyOf(r.key) === 'build_now').map(r => r.value); // the panel's "Rebuild now"
  return hash_(['People', 'Roles', 'Checklists', 'Tasks', 'Assignments', 'Shifts', 'Holidays'].map(rows_)
    .concat([fmt(new Date(), 'yyyy-MM'), buildNow, FORM_LAYOUT]));
}

/** Called by kcl_bot's quickBuild() every 5 minutes and plan() hourly: one sheet read, a build only when something changed. */
function buildIfChanged() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('BUILD_STEP')) return 'already scheduled';
  return props.getProperty('BUILD_HASH') !== inputsHash_() ? buildAll() : 'no change';
}

/**
 * Forms first, then one tab per person. Saves its place and reschedules itself near the time limit.
 * One build at a time (document lock, separate from the bot's script lock, so a long build never delays reminders):
 * two at once could create the same form twice.
 */
function buildAll(start) { // start: structure()'s start time; a trigger passes an event object instead
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) return 'busy: another build is running';
  try { return buildAll_(typeof start === 'number' ? start : Date.now()); } finally { lock.releaseLock(); }
}

/** Saves where the build stopped and runs buildAll again in a minute. */
function continueLater_(props, step, msg) {
  props.setProperty('BUILD_STEP', String(step));
  ScriptApp.newTrigger('buildAll').timeBased().after(60000).create();
  return msg;
}

function buildAll_(t0) {
  const props = PropertiesService.getScriptProperties();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'buildAll').forEach(t => ScriptApp.deleteTrigger(t));
  const ss = SpreadsheetApp.getActive(), lists = roleLists_(), roles = rows_('Roles'), people = rows_('People');
  const forms = buildForms_(ss, formLists_(lists, people, roles), t0);
  if (!forms) return continueLater_(props, 0, 'continuing: forms not finished'); // people start over: none was built
  const holidays = rows_('Holidays').filter(h => yes(h.active)).map(h => h.date);
  const month = fmt(new Date(), 'yyyy-MM');
  const steps = people.filter(p => p.employee_id);
  for (let i = Number(props.getProperty('BUILD_STEP') || 0); i < steps.length; i++) {
    if (Date.now() - t0 > BATCH_MS) return continueLater_(props, i, 'continuing at ' + i + ' of ' + steps.length);
    personTab_(ss, steps[i], listFor_(steps[i], lists, roles), month, holidays);
  }
  home_(ss, forms, people.filter(p => listFor_(p, lists, roles)).length);
  props.deleteProperty('BUILD_STEP');
  props.setProperty('BUILD_HASH', inputsHash_());
  return 'built ' + steps.length + ' people, ' + Object.keys(forms).length + ' forms';
}

/**
 * One form per role: Employee ID, one checkbox question per checklist (titled with its name), Reason.
 * Rebuilt (questions renamed, choices replaced, responses kept) only when the role's checklists or tasks change.
 * A role's first build reuses the form of the old designation with the same name, so existing links keep working.
 * Returns null when it stopped near the time limit: each finished form's row already carries its hash, so the next
 * run skips it. A form with an untitled item (a run killed between add and setTitle) is rebuilt even if unchanged.
 */
function buildForms_(ss, wanted, t0) {
  const sh = ss.getSheetByName('Forms'), head = header_(sh), recs = rows_('Forms');
  const out = {}, taken = new Set();
  const keyOfRec = r => r.role_id + '|' + keyOf(r.shift);
  // Reuse, in order: the form already made for this role and shift; then (a role newly split by shift, or merged back)
  // a form of the same role that no wanted form claims; then the old designation form of the same name.
  const pickRec = k => {
    const list = wanted[k], id = list.role.role_id;
    const free = r => !taken.has(r._row) && !(keyOfRec(r) in wanted);
    return recs.filter(r => keyOfRec(r) === k)[0] || recs.filter(r => r.role_id === id && free(r))[0] ||
      recs.filter(r => !r.role_id && free(r) && keyOf(r.role || r.designation) === keyOf(list.role.name))[0];
  };
  const keys = Object.keys(wanted).sort();
  for (const k of keys) {
    if (Date.now() - t0 > FORMS_MS) return null;
    const list = wanted[k], id = list.role.role_id, shift = list.shift;
    const name = list.role.name + (shift ? ' · shift ' + shift : '');
    const h = hash_([FORM_LAYOUT, name, list.sections.map(x => [x.checklist.name, x.tasks.map(t => [t.no, t.task, t.frequency, t.shifts, t.mandatory])])]);
    const rec = pickRec(k);
    if (rec) taken.add(rec._row);
    let form = null;
    if (rec && rec.form_id) try { form = FormApp.openById(rec.form_id); } catch (e) { form = null; } // deleted by hand
    if (form && rec.tasks_hash === h && keyOfRec(rec) === k && form.getItems().every(it => it.getTitle())) { out[k] = rec; continue; }
    if (!form) form = newForm_(ss, name);
    else form.setTitle('KCL checklist: ' + name);
    form.setDescription('Tick every task you finished this shift. Tasks marked * are mandatory. Extra work and feedback at the end are optional.')
      .setProgressBar(true).setConfirmationMessage('Thank you. Your checklist is saved.');
    const items = form.getItems();
    const idItem = items.filter(it => it.getTitle() === 'Employee ID')[0];
    const reason = items.filter(it => it.getTitle() === 'Reason')[0];
    // Only checkbox items are task questions: the optional part (and anything else) is never reused or deleted here.
    const boxes = form.getItems(FormApp.ItemType.CHECKBOX);
    list.sections.forEach((sec, i) => {
      let box = boxes[i] && boxes[i].asCheckboxItem();
      if (!box) { box = form.addCheckboxItem(); form.moveItem(box.getIndex(), reason.getIndex()); }
      box.setTitle(sec.checklist.name).setHelpText('Tick every task you finished. * = mandatory.')
        .setChoiceValues(sec.tasks.map(t => t.no + '. ' + t.task + (keyOf(t.mandatory) === 'y' ? ' *' : '')));
    });
    // ponytail: a checklist taken off the role removes its question; past answers stay in the response tab.
    boxes.slice(list.sections.length).forEach(it => form.deleteItem(it));
    optionalPart_(form);
    const prefill = form.createResponse().withItemResponse(idItem.asTextItem().createResponse('EMPID')).toPrefilledUrl();
    const vals = { role_id: id, role: list.role.name, designation: list.role.name, shift: shift, form_id: form.getId(), fill_url: form.getPublishedUrl(),
      edit_url: form.getEditUrl(), prefill_url: prefill.replace('EMPID', '{employee_id}'), tasks_hash: h,
      built_at: fmt(new Date(), 'yyyy-MM-dd HH:mm') };
    const row = head.map(c => (c in vals ? vals[c] : rec ? rec[c] : '')); // by header: old sheets have extra columns
    if (rec) sh.getRange(rec._row, 1, 1, row.length).setValues([row]);
    else sh.appendRow(row);
    out[k] = vals;
  }
  // ponytail: a form no longer wanted (its shift has nobody left) keeps its row and link; nobody is sent to it.
  return out;
}

/**
 * After Reason: "Did you do extra work?", then one section per extra work (up to EXTRA_MAX, each with "Add another?"),
 * then "Feedback (optional)": Rate us 1-5 and Suggestions. Items are found by type and title and made only when
 * missing, so a rebuild adds nothing and the response columns stay put. Yes -> the next Extra work section;
 * No or blank -> Feedback. A page break's go-to applies to the section BEFORE it, so each Extra work break points at
 * Feedback: that is where a blank answer goes. A half-made part (a build stopped mid-way) is finished by title.
 * A run killed between add...Item() and setTitle() leaves an untitled item: an untitled section holds no answers and
 * is deleted (the routing below is set afresh); an untitled question is reused for the next missing one of its type.
 * ponytail: one with an "Add another?" missing in the middle would need tidying by hand.
 */
function optionalPart_(form) {
  const T = FormApp.ItemType;
  form.getItems(T.PAGE_BREAK).filter(x => !x.getTitle()).forEach(x => form.deleteItem(x));
  // An existing item (generic, so cast it), else an untitled one of its type, else a new one at the end (already typed).
  const get = (type, title, from) => {
    const after = form.getItems(type).filter(x => x.getIndex() > (from === undefined ? -1 : from));
    const it = after.filter(x => x.getTitle() === title)[0] || after.filter(x => !x.getTitle()).map(x => x.setTitle(title))[0];
    if (type === T.MULTIPLE_CHOICE) return it ? it.asMultipleChoiceItem() : form.addMultipleChoiceItem().setTitle(title);
    if (type === T.PAGE_BREAK) return it ? it.asPageBreakItem() : form.addPageBreakItem().setTitle(title);
    if (type === T.TEXT) return it ? it.asTextItem() : form.addTextItem().setTitle(title);
    if (type === T.SCALE) return it ? it.asScaleItem() : form.addScaleItem().setTitle(title);
    return it ? it.asParagraphTextItem() : form.addParagraphTextItem().setTitle(title);
  };
  const ask = get(T.MULTIPLE_CHOICE, EXTRA_Q).setHelpText('Optional. Work you did today that is not on your checklist.');
  const pages = [], more = [];
  for (let n = 1; n <= EXTRA_MAX; n++) {
    pages.push(get(T.PAGE_BREAK, extraTitle_(n)).setHelpText('Optional. One piece of extra work.'));
    const text = get(T.TEXT, extraTitle_(n)).setHelpText('What did you do? A few words.');
    if (n < EXTRA_MAX) more.push(get(T.MULTIPLE_CHOICE, MORE_Q, text.getIndex()));
  }
  const fb = get(T.PAGE_BREAK, FEEDBACK_PAGE).setHelpText('Optional. Tell us how we are doing.');
  get(T.SCALE, RATE_Q).setBounds(1, 5).setLabels('Poor', 'Excellent');
  get(T.PARAGRAPH_TEXT, SUGGEST_Q).setHelpText('Anything we could do better?');
  ask.setChoices([ask.createChoice('Yes', pages[0]), ask.createChoice('No', fb)]);
  more.forEach((m, i) => m.setChoices([m.createChoice('Yes', pages[i + 1]), m.createChoice('No', fb)]));
  pages.forEach(p => p.setGoToPage(fb));
}

function newForm_(ss, name) {
  const form = FormApp.create('KCL checklist: ' + name)
    .setDescription('Tick every task you finished this shift. Tasks marked * are mandatory.');
  form.addTextItem().setTitle('Employee ID').setRequired(true);
  form.addParagraphTextItem().setTitle('Reason').setHelpText('If a task is not done, why?');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  const tab = ss.getSheets().filter(s => (s.getFormUrl() || '').indexOf(form.getId()) >= 0)[0];
  if (tab) { tab.setName(('Form: ' + name).slice(0, 100)); tab.hideSheet(); }
  return form;
}

const tabName_ = p => (p.employee_id + ' ' + p.name).slice(0, 100);
const daysIn_ = month => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
const DAY0 = 4; // day 1 is column D: No | Task | Freq | 1..31
const blank_ = n => Array(n).fill('');

/**
 * One printable tab per person: tasks as rows, days as columns, newest month on top.
 * Not pilot (inactive, or no checklist): an existing tab is hidden; none is created.
 * A checklist change mid-month adds a fresh block on top, carrying ticks over by task text;
 * the old block stays below, relabelled. Nothing is deleted.
 */
function personTab_(ss, p, list, month, holidays) {
  const ppl = ss.getSheetByName('People');
  let sh = (p.tab && ss.getSheetByName(p.tab)) || ss.getSheetByName(tabName_(p));
  if (!list) { if (sh && !sh.isSheetHidden()) sh.hideSheet(); return; }
  const fresh = !sh;
  if (fresh) {
    sh = ss.insertSheet(tabName_(p));
    // A new tab is 26 x 1000 empty cells; trim to 34 columns so 70 tabs stay far below the 10M-cell limit.
    if (sh.getMaxColumns() > DAY0 + 30) sh.deleteColumns(DAY0 + 31, sh.getMaxColumns() - DAY0 - 30);
    if (sh.getMaxColumns() < DAY0 + 30) sh.insertColumnsAfter(sh.getMaxColumns(), DAY0 + 30 - sh.getMaxColumns());
    if (sh.getMaxRows() > 60) sh.deleteRows(61, sh.getMaxRows() - 60);
    sh.setHiddenGridlines(true);
    sh.setFrozenColumns(3);
    sh.setColumnWidth(1, 36); sh.setColumnWidth(2, 380); sh.setColumnWidth(3, 70);
    for (let c = DAY0; c < DAY0 + 31; c++) sh.setColumnWidth(c, 26);
  } else {
    if (sh.getName() !== tabName_(p)) sh.setName(tabName_(p)); // name changed in People
    if (sh.isSheetHidden()) sh.showSheet();
  }
  if (p.tab !== sh.getName()) {
    const col = header_(ppl).indexOf('tab') + 1;
    ppl.getRange(p._row, col, 1, 2).setValues([[sh.getName(), fmt(new Date(), 'yyyy-MM-dd HH:mm')]]);
  }

  const tasks = list.tasks;
  const label = 'Month ' + month;
  const top = fresh ? [] : sh.getRange(1, 1, Math.min(Math.max(sh.getLastRow(), 1), 60), DAY0 + 30).getDisplayValues();
  const current = top.length > 0 && top[0][0] === label;
  const oldTasks = [];
  let extraAt = -1; // the block's Extra work row (0-based), right after its tasks
  if (current) for (let r = 2; r < top.length && top[r][1] !== ''; r++) {
    if (top[r][1] === EXTRA_ROW) { extraAt = r; break; }
    oldTasks.push(top[r][1]);
  }
  if (current && JSON.stringify(oldTasks) === JSON.stringify(tasks.map(t => t.task))) {
    if (extraAt < 0) { // a block from before the Extra work row: add the row in place
      sh.insertRowsAfter(2 + tasks.length, 1);
      sh.getRange(3 + tasks.length, 1, 1, 3).setValues([['', EXTRA_ROW, 'count']]);
      sh.getRange(3 + tasks.length, 1, 1, DAY0 + 30).setFontStyle('italic').setHorizontalAlignment('center');
    }
    return; // nothing changed
  }

  const ticks = {};
  let extra = blank_(31), notes = blank_(31); // the Extra work row: counts per day, the work itself as cell notes
  if (current) {
    oldTasks.forEach((t, j) => { ticks[t] = top[j + 2].slice(DAY0 - 1); });
    if (extraAt >= 0) {
      extra = top[extraAt].slice(DAY0 - 1, DAY0 + 30);
      notes = sh.getRange(extraAt + 1, DAY0, 1, 31).getNotes()[0];
    }
    sh.getRange(1, 1).setValue(label + ' (before checklist change ' + fmt(new Date(), 'yyyy-MM-dd HH:mm') + ')');
  }
  const days = daysIn_(month), height = tasks.length + 4; // title, header, tasks, extra work, spacer
  if (sh.getLastRow() > 0) sh.insertRowsBefore(1, height);
  if (sh.getMaxRows() < height) sh.insertRowsAfter(sh.getMaxRows(), height - sh.getMaxRows());
  const shift = p.shift_type === 'Rotating' ? 'Shift ' + (p.current_shift || '?') : 'General shift';
  const off = p.weekly_off || 'Sun'; // ponytail: blank weekly off = Sunday, an ASSUMPTION KCL has not confirmed
  const blank = n => Array(n).fill('');
  const dayNums = Array.from({ length: days }, (_, d) => d + 1);
  const values = [
    // B1:C1 stay empty so the month label in narrow column A spills over them, on screen and in print.
    [label, '', '', p.employee_id + '  ' + p.name + '  ·  ' + list.role.name + '  ·  ' + shift + '  ·  off ' + off +
      (p.weekly_off ? '' : ' (assumed)')].concat(blank(30)),
    ['No', 'Task', 'Freq'].concat(dayNums, blank(31 - days)),
  ].concat(tasks.map(t => [t.no, t.task, t.frequency].concat((ticks[t.task] || blank(31)).slice(0, 31))),
    [['', EXTRA_ROW, 'count'].concat(extra)], [blank(DAY0 + 30)]);
  sh.getRange(1, 1, height, DAY0 + 30).setValues(values);
  if (notes.some(String)) sh.getRange(3 + tasks.length, DAY0, 1, 31).setNotes([notes]);

  sh.getRange(1, 1, 2, DAY0 + 30).setFontWeight('bold');
  sh.getRange(2, 1, 1, DAY0 + 30).setBackground('#1f3864').setFontColor('#ffffff').setHorizontalAlignment('center');
  sh.getRange(3, 2, tasks.length, 1).setWrap(true);
  sh.getRange(2, 1, tasks.length + 2, DAY0 - 1 + days).setBorder(true, true, true, true, true, true);
  sh.getRange(3, DAY0, tasks.length + 1, days).setHorizontalAlignment('center');
  sh.getRange(3 + tasks.length, 1, 1, DAY0 + 30).setFontStyle('italic');
  dayNums.forEach(d => { // shade days off so the printed sheet shows them
    const date = month + '-' + String(d).padStart(2, '0');
    const dow = DAYS[new Date(date + 'T12:00:00Z').getUTCDay()];
    if (dow === off || holidays.indexOf(date) >= 0) sh.getRange(3, DAY0 + d - 1, tasks.length, 1).setBackground('#d9d9d9');
  });
}

/** Home: links to every tab and form, and today's counts (by shift date) as live formulas. */
function home_(ss, forms, pilotCount) {
  const sh = ss.getSheetByName('Home') || ss.insertSheet('Home', 0);
  const link = name => { const s = ss.getSheetByName(name); return s ? '=HYPERLINK("#gid=' + s.getSheetId() + '","' + name + '")' : name; };
  const count = status => '=COUNTIFS(Submissions!B:B,$B$3,Submissions!H:H,"' + status + '")';
  const rows = [
    ['KCL Activity: Home', ''],
    ['Dashboard', '=HYPERLINK("' + DASHBOARD_URL + '","Open the dashboard")'],
    ['Today (shift date)', '=TEXT(NOW(),"yyyy-mm-dd")'],
    ['On time', count('On time')], ['Late', count('Late')], ['Not submitted', count('Not submitted')],
    ['Active people', '=COUNTIF(People!K:K,"Y")'],
    ['Pilot people (have a checklist)', pilotCount],
    ['', ''], ['Tabs', ''],
  ].concat(Object.keys(TABS).map(t => ['', link(t)]),
    [['', ''], ['Checklist forms', '']],
    Object.keys(forms).map(k => [forms[k].role + (forms[k].shift ? ' · shift ' + forms[k].shift : ''), '=HYPERLINK("' + forms[k].fill_url + '","Open form")']));
  sh.clear();
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 1).setFontSize(16).setFontWeight('bold');
  sh.getRange(2, 1, rows.length - 1, 1).setFontWeight('bold');
  sh.setColumnWidth(1, 260); sh.setColumnWidth(2, 280);
  sh.setHiddenGridlines(true);
}
