/**
 * KCL (KMOULD) Activity Checklist Bot — constants, config and sheet access.
 *
 * ┌──────────────────────────────────────────────────────────────────────┐
 * │ SHIFT DEADLINES ARE PLACEHOLDERS — NOT CONFIRMED BY THE CLIENT.      │
 * │ deadline / reminder_at / followup_at / summary_at in the Shifts tab  │
 * │ were seeded from data/shifts.csv and are pending KCL confirmation.   │
 * │ Change them in the Shifts tab; no code change is needed.             │
 * └──────────────────────────────────────────────────────────────────────┘
 *
 * Secrets live in Script Properties only. Never log them.
 */

var TZ = 'Asia/Kolkata';

var TAB = {
  CONFIG: 'Config',
  SHIFTS: 'Shifts',
  EMPLOYEES: 'Employees',
  MANAGERS: 'Managers',
  CHECKLISTS: 'Checklists',
  HOLIDAYS: 'Holidays',
  SUBMISSIONS: 'Submissions',
  TASK_DETAILS: 'Task Details',
  MESSAGE_LOG: 'Message Log',
  SETUP_GAPS: 'Setup Gaps',
  TRIGGER_LOG: 'Trigger Log'
};

var HEADERS = {};
HEADERS[TAB.CONFIG] = ['key', 'value', 'notes'];
HEADERS[TAB.SHIFTS] = ['shift', 'start', 'end', 'deadline', 'reminder_at', 'followup_at', 'summary_at', 'days', 'crosses_midnight'];
HEADERS[TAB.EMPLOYEES] = ['employee_id', 'name', 'whatsapp', 'designation', 'department', 'shift_type', 'current_shift', 'weekly_off', 'can_work_c', 'reporting_manager', 'active', 'pin_hash'];
HEADERS[TAB.MANAGERS] = ['role', 'name', 'whatsapp', 'shifts'];
HEADERS[TAB.CHECKLISTS] = ['designation', 'task_no', 'task', 'frequency', 'applies_to_shifts', 'mandatory'];
HEADERS[TAB.HOLIDAYS] = ['date', 'description'];
HEADERS[TAB.SUBMISSIONS] = ['employee_id', 'name', 'designation', 'date', 'shift', 'deadline', 'submitted_at', 'status', 'minutes_late', 'tasks_done', 'tasks_total', 'completion_pct', 'not_done_list', 'reason', 'source', 'checklist_source', 'notes'];
HEADERS[TAB.TASK_DETAILS] = ['date', 'shift', 'employee_id', 'task_no', 'task', 'status'];
HEADERS[TAB.MESSAGE_LOG] = ['timestamp', 'to_number', 'employee_id', 'template', 'params_json', 'result', 'provider_message_id', 'error'];
HEADERS[TAB.SETUP_GAPS] = ['category', 'item', 'count', 'detail'];
HEADERS[TAB.TRIGGER_LOG] = ['timestamp', 'function', 'shift', 'note'];

/** Columns the code adds but the client CSVs don't carry. */
var OPTIONAL_HEADERS = {};
OPTIONAL_HEADERS[TAB.EMPLOYEES] = ['pin_hash'];

var STATUS = { ON_TIME: 'On time', LATE: 'Late', MISSED: 'Not submitted' };
var TASK_STATES = ['Done', 'Not done', 'NA'];

var GENERIC_TASKS = [
  'Shift handover completed',
  'Work area cleaned',
  'Machine/area checks done',
  'Issues reported to supervisor',
  'Shift log updated'
];

var WEEKLY_DAY = 'Mon';      // "Weekly" tasks apply on this day
var MONTHLY_DATE = 1;        // "Monthly" tasks apply on this day of the month
var LOOKUP_FAIL_CAP = 30;    // failed ID lookups per minute (whole script) before lookups pause
var MAX_ID_LENGTH = 40;      // longer input is treated as not found
var RUN_PREFIX = 'RUN_';     // Script Property prefix for pending one-off trigger runs
var HANDLER_FNS = ['sendReminders', 'sendFollowups', 'sendSummary'];

var CONFIG_DEFAULTS = [
  ['timezone', TZ, 'Informational. Code and manifest use Asia/Kolkata.'],
  ['dry_run', 'TRUE', 'TRUE = log messages to Message Log, send nothing. Anything other than FALSE counts as TRUE.'],
  ['wa_provider', 'meta', 'meta | aisensy | wati. Script Property WA_PROVIDER overrides this.'],
  ['reminder_minutes_before', '30', 'Used only when a shift has no reminder_at.'],
  ['followup_minutes_after', '10', 'Used only when a shift has no followup_at.'],
  ['copy_manager_on_followup', 'TRUE', 'Also send the overdue message to the reporting manager.'],
  ['send_confirmation', 'TRUE', 'Send activity_sheet_received after each submission.'],
  ['language', 'en', 'Meta template language code (English).'],
  ['webapp_url', '', 'Paste the Web App /exec URL after deploying. This one link is shared with all staff.'],
  ['require_pin', 'FALSE', 'Hook for later. PIN check is not built: TRUE would block every lookup.']
];

/** Tests only: { key: value } that wins over the Config tab. */
var CONFIG_OVERRIDE_ = null;
/** Tests only: a { get, put } stand-in for CacheService. */
var RATE_CACHE_OVERRIDE_ = null;
var configCache_ = null;

function setting_(key) {
  if (CONFIG_OVERRIDE_ && CONFIG_OVERRIDE_.hasOwnProperty(key)) return String(CONFIG_OVERRIDE_[key]);
  if (!configCache_) {
    configCache_ = {};
    readTable_(TAB.CONFIG).forEach(function (r) { configCache_[r.key] = r.value; });
  }
  if (configCache_.hasOwnProperty(key)) return configCache_[key];
  var def = CONFIG_DEFAULTS.filter(function (d) { return d[0] === key; })[0];
  return def ? def[1] : '';
}

function flag_(key) { return isYes_(setting_(key)); }

/** Fail-safe: only an explicit FALSE turns dry run off. */
function isDryRun_() { return String(setting_('dry_run')).trim().toLowerCase() !== 'false'; }

function provider_() {
  return (prop_('WA_PROVIDER') || setting_('wa_provider') || 'meta').trim().toLowerCase();
}

function prop_(name) { return PropertiesService.getScriptProperties().getProperty(name) || ''; }

function requiredProp_(name) {
  var v = prop_(name);
  if (!v) throw new Error('Script Property ' + name + ' is not set');
  return v;
}

function webAppUrl_() {
  var url = setting_('webapp_url') || ScriptApp.getService().getUrl();
  if (!url) throw new Error('webapp_url is empty: deploy the Web App and paste its /exec URL into Config');
  return url;
}

function isYes_(v) { return ['y', 'yes', 'true', '1'].indexOf(String(v || '').trim().toLowerCase()) >= 0; }

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ── Sheet access by header name ──────────────────────────────────────────

function sheet_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Missing tab "' + name + '". Run createAllTabs() or seedFromCsv().');
  return sh;
}

function headerOf_(sh) {
  return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0]
    .map(function (h) { return String(h).trim(); });
}

/** Rows as objects keyed by header; each carries _row (1-based sheet row). Display values, so times stay "HH:mm". */
function readTable_(name) {
  var values = sheet_(name).getDataRange().getDisplayValues();
  var head = values[0].map(function (h) { return String(h).trim(); });
  var out = [];
  for (var i = 1; i < values.length; i++) {
    if (!values[i].join('').trim()) continue;
    var o = { _row: i + 1 };
    for (var j = 0; j < head.length; j++) if (head[j]) o[head[j]] = String(values[i][j]).trim();
    out.push(o);
  }
  return out;
}

function toRow_(head, obj) {
  return head.map(function (h) { var v = obj[h]; return v === undefined || v === null ? '' : v; });
}

function appendRows_(name, objs) {
  if (!objs.length) return;
  var sh = sheet_(name);
  var head = headerOf_(sh);
  var start = sh.getLastRow() + 1;
  var need = start + objs.length - 1 - sh.getMaxRows();
  if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need + 500); // inserted rows keep the text format
  sh.getRange(start, 1, objs.length, head.length).setValues(objs.map(function (o) { return toRow_(head, o); }));
}

/** Overwrites only the columns present in obj. */
function updateRow_(name, rowNum, obj) {
  var sh = sheet_(name);
  var head = headerOf_(sh);
  var range = sh.getRange(rowNum, 1, 1, head.length);
  var row = range.getValues()[0];
  head.forEach(function (h, j) { if (obj.hasOwnProperty(h)) row[j] = obj[h] === null ? '' : obj[h]; });
  range.setValues([row]);
}

/** ponytail: one deleteRow per row; fine for a task list (≤25 rows), batch it if used for bulk. */
function deleteRows_(name, rowNums) {
  var sh = sheet_(name);
  rowNums.slice().sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
}

function logTrigger_(fn, shift, note) {
  appendRows_(TAB.TRIGGER_LOG, [{ timestamp: fmt_(new Date(), 'yyyy-MM-dd HH:mm:ss'), 'function': fn, shift: shift || '', note: note || '' }]);
}
