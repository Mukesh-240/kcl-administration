/**
 * KCL checklist system: one-time setup. Paste into a NEW Apps Script project (script.google.com),
 * not into kcl_bot.gs. Run setup(), then (test sheet only) seedTestData().
 *
 * Safe to run again: it only ADDS what is missing (forms, questions, tabs, columns, settings).
 * It never deletes a row, a tab or a question. A tab that is in the way of a form link is
 * renamed "<name> (before setup yyyy-MM-dd)", never removed.
 */
var SETUP = {
  MAIN_SHEET_ID: '1RssSV2BLruXRn22SWFZKxruui3bLJZYrqh1zlnhFjjQ',
  FEEDBACK_SHEET_ID: '',     // blank: first run creates "KCL Feedback" and remembers its ID
  SERVICE_ACCOUNT: 'kcl-dashboard@kcl-checklist.iam.gserviceaccount.com', // the dashboard; gets edit on main, view on feedback
  TZ: 'Asia/Kolkata',
};

// Non-form tabs in the main sheet. Column names match what kcl_bot.gs and the dashboard read.
var MAIN_TABS = {
  Employees: ['employee_id', 'name', 'phone', 'shift', 'deadline', 'tasks_total', 'form_link', 'manager_id', 'active'],
  Submissions: ['employee_id', 'date', 'shift', 'tasks_done', 'tasks_total', 'submitted_at', 'source', 'status'],
  Messages: ['timestamp', 'employee_id', 'type', 'message', 'delivery_status'],
  Users: ['email', 'role', 'manager_id', 'failed_logins', 'locked_until'],
  Settings: ['key', 'value'],
  AdminLog: ['timestamp', 'email', 'action', 'details'],
};
// Added only when the key is missing; an existing value is never changed.
// DRY_RUN is NOT a setting: kcl_bot.gs uses its own `const DRY_RUN = true` at the top of the script.
var DEFAULT_SETTINGS = [['form_open', 'yes']];

// A form tab's columns are "Timestamp" + these question titles, so the titles ARE the column names.
var FORMS = {
  checklist: {
    sheet: 'main', tab: 'Responses', title: 'KCL daily checklist',
    description: 'Fill this once per shift, before your deadline.',
    items: [
      { title: 'Employee ID', type: 'text', required: true, help: 'Example: E001' },
      // kcl_bot.gs counts the ticked boxes (comma-separated answer), so this MUST be a checkbox question.
      // ponytail: placeholder task names until KCL sends the real list; edit the choices in the form.
      { title: 'Tasks done', type: 'checkbox', required: true, help: 'Tick every task you finished today.',
        choices: ['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5', 'Task 6', 'Task 7'] },
      { title: 'Reason', type: 'paragraph', help: 'If some tasks are not done, why?' },
    ],
  },
  review: {
    sheet: 'feedback', tab: 'KCL_Review', title: 'KCL checklist system: review (owner, MD, managers)',
    description: 'Tell us how the checklist system is working for you.',
    items: [
      { title: 'Name', type: 'text', required: true },
      { title: 'Role', type: 'choice', required: true, choices: ['Owner', 'MD', 'Manager'] },
      { title: 'Rating', type: 'scale', required: true, help: '1 = poor, 5 = excellent' },
      { title: 'What works', type: 'paragraph' },
      { title: 'What to change', type: 'paragraph' },
      { title: 'Missing feature', type: 'paragraph' },
    ],
  },
  employee: {
    sheet: 'feedback', tab: 'Employee_Feedback', title: 'KCL: other work and suggestions (optional)',
    description: 'Optional. Tell us about extra work you did, and how we can improve.',
    items: [
      { title: 'Employee ID', type: 'text', required: true, help: 'Example: E001' },
      { title: 'Other work', type: 'paragraph', help: 'One item per line' },
      { title: 'Rating', type: 'scale', help: '1 = poor, 5 = excellent' },
      { title: 'Suggestion', type: 'paragraph' },
    ],
  },
};

function setup() {
  var main = SpreadsheetApp.openById(SETUP.MAIN_SHEET_ID);
  var feedback = feedbackSheet_();
  var sheets = { main: main, feedback: feedback };
  var report = [];
  // A copied sheet keeps its old time zone (the test copy was America/Los_Angeles); timestamps must be IST.
  [main, feedback].forEach(function (ss) { ss.setSpreadsheetTimeZone(SETUP.TZ); });

  Object.keys(MAIN_TABS).forEach(function (t) { ensureTab_(main, t, MAIN_TABS[t]); });
  ensureSettings_(main);

  Object.keys(FORMS).forEach(function (k) {
    var spec = FORMS[k];
    var form = linkForm_(k, spec, sheets[spec.sheet]);
    report.push(spec.title + '\n  fill: ' + form.getPublishedUrl() + '\n  edit: ' + form.getEditUrl());
    // kcl_bot.gs counts ticked boxes; a reused older form may still ask "Tasks done" as a number.
    form.getItems().forEach(function (i) {
      if (k === 'checklist' && i.getTitle().trim() === 'Tasks done' && String(i.getType()) !== 'CHECKBOX')
        report.push('WARNING: "Tasks done" on this form is ' + i.getType() + ', not checkboxes. kcl_bot.gs will count it wrong. Change it in the form editor.');
    });
  });

  if (SETUP.SERVICE_ACCOUNT) {
    DriveApp.getFileById(main.getId()).addEditor(SETUP.SERVICE_ACCOUNT);       // dashboard writes form_open, employees, users, log
    DriveApp.getFileById(feedback.getId()).addViewer(SETUP.SERVICE_ACCOUNT);   // dashboard only reads feedback
  }
  report.unshift('Main sheet: ' + main.getUrl(), 'Feedback sheet: ' + feedback.getUrl() + '  (FEEDBACK_SHEET_ID=' + feedback.getId() + ')');
  console.log(report.join('\n'));
  return report.join('\n');
}

function feedbackSheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = SETUP.FEEDBACK_SHEET_ID || props.getProperty('FEEDBACK_SHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('KCL Feedback');
  props.setProperty('FEEDBACK_SHEET_ID', ss.getId());
  return ss;
}

/** Creates the tab if missing, then appends any missing header to the right. */
function ensureTab_(ss, name, cols) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var width = sh.getLastColumn();
  var have = width ? sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
  var add = cols.filter(function (c) { return have.indexOf(c) < 0; });
  if (add.length) sh.getRange(1, have.length + 1, 1, add.length).setValues([add]);
  return sh;
}

function ensureSettings_(ss) {
  var sh = ss.getSheetByName('Settings');
  var keys = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).trim().toLowerCase(); }) : [];
  DEFAULT_SETTINGS.forEach(function (kv) { if (keys.indexOf(kv[0].toLowerCase()) < 0) sh.appendRow(kv); });
}

/**
 * Returns the form for `spec`, linked to the tab spec.tab:
 * 1. the tab is already form-linked -> reuse that form (keeps kcl_bot's existing form);
 * 2. else the form we created last run, else a new one; link it and rename its tab to spec.tab.
 */
function linkForm_(key, spec, ss) {
  var props = PropertiesService.getScriptProperties();
  var tab = ss.getSheetByName(spec.tab);
  var form = null;
  if (tab && tab.getFormUrl()) form = FormApp.openByUrl(tab.getFormUrl());
  if (!form && props.getProperty('FORM_' + key)) {
    try { form = FormApp.openById(props.getProperty('FORM_' + key)); } catch (e) { form = null; } // deleted by hand
  }
  if (!form) form = FormApp.create(spec.title).setDescription(spec.description || '');
  addMissingItems_(form, spec.items);

  if (!(tab && tab.getFormUrl())) {
    var linked = linkedTab_(ss, form);
    if (!linked) {
      form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
      SpreadsheetApp.flush();
      linked = linkedTab_(ss, form);
    }
    if (!linked) throw new Error('Linked ' + spec.title + ' but could not find its tab. Run setup() again.');
    if (linked.getName() !== spec.tab) {
      if (tab) tab.setName(spec.tab + ' (before setup ' + Utilities.formatDate(new Date(), SETUP.TZ, 'yyyy-MM-dd') + ')');
      linked.setName(spec.tab);
    }
  }
  props.setProperty('FORM_' + key, form.getId());
  return form;
}

function linkedTab_(ss, form) {
  return ss.getSheets().filter(function (s) {
    var url = s.getFormUrl();
    if (!url) return false;
    try { return FormApp.openByUrl(url).getId() === form.getId(); } catch (e) { return false; }
  })[0] || null;
}

/** Adds questions whose title is not on the form yet. Existing questions are left exactly as they are. */
function addMissingItems_(form, items) {
  var have = form.getItems().map(function (i) { return i.getTitle().trim(); });
  items.forEach(function (it) {
    if (have.indexOf(it.title) >= 0) return;
    var q;
    if (it.type === 'paragraph') q = form.addParagraphTextItem();
    else if (it.type === 'scale') q = form.addScaleItem().setBounds(1, 5).setLabels('Poor', 'Excellent');
    else if (it.type === 'choice') q = form.addMultipleChoiceItem().setChoiceValues(it.choices);
    else if (it.type === 'checkbox') q = form.addCheckboxItem().setChoiceValues(it.choices);
    else {
      q = form.addTextItem();
      if (it.type === 'number') q.setValidation(FormApp.createTextValidation().requireWholeNumber().setHelpText('Enter a whole number').build());
    }
    q.setTitle(it.title).setRequired(!!it.required);
    if (it.help) q.setHelpText(it.help);
  });
}

// ---------------------------------------------------------------------------------------------
// TEST DATA (clearly dummy). Run once on the TEST sheet only, after setup().
// Skips everything if E001 already exists, so running it twice adds nothing.
// Phone numbers are +91 00000 0000x, which cannot belong to anyone. DRY_RUN stays TRUE.
// ---------------------------------------------------------------------------------------------
var TEST_EMPLOYEES = [
  // id, name, shift, deadline (= shift end), tasks_total, manager_id. Morning 06-14, Evening 14-22, Night 22-06.
  ['E001', 'Test Arun (dummy)', 'Morning', '14:00', 6, 'M01'],
  ['E002', 'Test Priya (dummy)', 'Evening', '22:00', 5, 'M01'],
  ['E003', 'Test Ravi (dummy)', 'Night', '06:00', 6, 'M01'],
  ['E004', 'Test Divya (dummy)', 'Morning', '14:00', 5, 'M02'],
  ['E005', 'Test Karthik (dummy)', 'Evening', '22:00', 7, 'M02'],
  ['E006', 'Test Meena (dummy)', 'Night', '06:00', 6, 'M02'],
];
var TEST_USERS = [['owner@kcl.test', 'owner', ''], ['md@kcl.test', 'md', ''], ['manager@kcl.test', 'manager', 'M01']];
var TEST_REASONS = ['Stock not delivered (dummy)', 'Machine under repair (dummy)', 'Short staffed (dummy)', 'Power cut (dummy)'];

function seedTestData() {
  var main = SpreadsheetApp.openById(SETUP.MAIN_SHEET_ID);
  var emp = main.getSheetByName('Employees');
  removeOldDummy_(main, emp);
  var ids = emp.getLastRow() > 1 ? emp.getRange(2, 1, emp.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  if (ids.indexOf('E001') >= 0) { console.log('Test data already there (E001 exists). Nothing added.'); return; }

  var checklist = FormApp.openById(PropertiesService.getScriptProperties().getProperty('FORM_checklist'));
  var idItem = checklist.getItems().filter(function (i) { return i.getTitle() === 'Employee ID'; })[0].asTextItem();
  appendByHeader_(emp, TEST_EMPLOYEES.map(function (e, i) {
    var link = checklist.createResponse().withItemResponse(idItem.createResponse(e[0])).toPrefilledUrl();
    return { employee_id: e[0], name: e[1], phone: '+91 00000 0000' + (i + 1), shift: e[2], deadline: e[3],
      tasks_total: e[4], form_link: link, manager_id: e[5], active: 'yes' };
  }));
  appendByHeader_(main.getSheetByName('Users'), TEST_USERS.map(function (u) { return { email: u[0], role: u[1], manager_id: u[2], failed_logins: 0 }; }));

  var subs = [], resp = [], msgs = [];
  for (var d = 14; d >= 1; d--) {                    // 14 past shift dates; today is left for live testing
    var day = Utilities.formatDate(new Date(Date.now() - d * 864e5), SETUP.TZ, 'yyyy-MM-dd');
    var midnight = new Date(day + 'T00:00:00+05:30').getTime();
    var stampAt = function (min) { return Utilities.formatDate(new Date(midnight + min * 6e4), SETUP.TZ, 'yyyy-MM-dd HH:mm:ss'); };
    TEST_EMPLOYEES.forEach(function (e, i) {
      // Shifts are dated by the day they START; a Night shift dated `day` ends at 06:00 the next morning.
      var dl = e[3].split(':'), end = (Number(dl[0]) * 60 + Number(dl[1]) + 1440 - 480) % 1440 + 480;
      if (midnight + (end + 60) * 6e4 > Date.now()) return; // shift (or its follow-up) not over yet: leave it to the bot
      var pick = (d * 7 + i * 3) % 10;               // fixed pattern: 6 on time, 2 late, 2 not submitted per 10
      var status = pick < 6 ? 'On time' : pick < 8 ? 'Late' : 'Not submitted';
      var at = stampAt(end + (status === 'Late' ? 12 + pick * 3 : -20 - pick * 4));
      var done = status === 'Not submitted' ? 0 : pick % 3 === 0 ? e[4] - 1 : e[4];
      var reason = done < e[4] ? TEST_REASONS[(d + i) % TEST_REASONS.length] : '';
      msgs.push({ timestamp: stampAt(end - 30), employee_id: e[0], type: 'reminder_30',
        message: 'Dummy reminder to ' + e[0] + ' (dry run, not sent)', delivery_status: 'dry run' });
      if (status === 'Not submitted') {
        subs.push({ employee_id: e[0], date: day, shift: e[2], tasks_done: 0, tasks_total: e[4], submitted_at: '', source: 'dummy', status: status });
        return;
      }
      resp.push({ 'Timestamp': at, 'Employee ID': e[0], 'Tasks done': FORMS.checklist.items[1].choices.slice(0, done).join(', '), 'Reason': reason });
      subs.push({ employee_id: e[0], date: day, shift: e[2], tasks_done: done, tasks_total: e[4], submitted_at: at, source: 'dummy', status: status });
    });
  }
  appendByHeader_(main.getSheetByName('Responses'), resp);
  appendByHeader_(main.getSheetByName('Submissions'), subs);
  appendByHeader_(main.getSheetByName('Messages'), msgs);

  var fb = feedbackSheet_();
  appendByHeader_(fb.getSheetByName('KCL_Review'), [
    { 'Timestamp': stamp_(3), 'Name': 'Test Owner (dummy)', 'Role': 'Owner', 'Rating': 4, 'What works': 'Seeing late staff at a glance', 'What to change': 'Bigger numbers on phone', 'Missing feature': 'Weekly email summary' },
    { 'Timestamp': stamp_(1), 'Name': 'Test Manager (dummy)', 'Role': 'Manager', 'Rating': 5, 'What works': 'Excel export', 'What to change': '', 'Missing feature': '' },
  ]);
  appendByHeader_(fb.getSheetByName('Employee_Feedback'), [
    { 'Timestamp': stamp_(5), 'Employee ID': 'E001', 'Other work': 'Stock count (dummy)\nTrained a new joiner (dummy)', 'Rating': 4, 'Suggestion': 'Shorter checklist on Sundays (dummy)' },
    { 'Timestamp': stamp_(4), 'Employee ID': 'E004', 'Other work': 'Fixed the printer (dummy)', 'Rating': '', 'Suggestion': '' },
    { 'Timestamp': stamp_(2), 'Employee ID': 'E002', 'Other work': '', 'Rating': 3, 'Suggestion': '' },
    { 'Timestamp': stamp_(1), 'Employee ID': 'E005', 'Other work': '', 'Rating': '', 'Suggestion': '' }, // every optional answer empty
  ]);
  console.log('Added ' + TEST_EMPLOYEES.length + ' employees, ' + subs.length + ' submissions, ' + resp.length + ' responses, ' + msgs.length + ' messages, 3 users, 6 feedback rows.');
}

/**
 * The copied test sheet had two old dummy rows: E001 and E002 on a "General" shift. Copies the Employees tab to
 * "Employees backup yyyy-MM-dd HH:mm", then deletes ONLY rows that are E001/E002 with shift "General". Anything else stays.
 */
function removeOldDummy_(main, emp) {
  var rows = emp.getRange(1, 1, emp.getLastRow(), emp.getLastColumn()).getValues();
  var id = rows[0].indexOf('employee_id'), shift = rows[0].indexOf('shift'), old = [];
  rows.forEach(function (r, i) {
    if (i && ['E001', 'E002'].indexOf(String(r[id]).trim()) >= 0 && String(r[shift]).trim() === 'General') old.push(i + 1);
  });
  if (!old.length) return;
  emp.copyTo(main).setName('Employees backup ' + Utilities.formatDate(new Date(), SETUP.TZ, 'yyyy-MM-dd HH:mm'));
  old.reverse().forEach(function (n) { emp.deleteRow(n); });
  console.log('Backed up Employees, then removed the old General-shift dummy rows ' + old.reverse().join(', ') + '.');
}

function pad_(n) { return (n < 10 ? '0' : '') + n; }
function stamp_(daysAgo) { return Utilities.formatDate(new Date(Date.now() - daysAgo * 864e5), SETUP.TZ, 'yyyy-MM-dd HH:mm:ss'); }

/** Appends objects under the matching header, whatever the column order. Unknown keys are dropped. */
function appendByHeader_(sh, objs) {
  if (!objs.length) return;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var rows = objs.map(function (o) { return head.map(function (h) { return o[h] === undefined ? '' : o[h]; }); });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, head.length).setValues(rows);
}
