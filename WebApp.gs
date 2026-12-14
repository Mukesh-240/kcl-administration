/**
 * The checklist page: ONE shared link for everyone (Config webapp_url).
 *   GET  [?e=<employee_id>]           → Page.html: type ID → "Are you NAME?" → checklist
 *   google.script.run lookupEmployee  → { found, name, designation } and nothing else
 *   google.script.run loadChecklist   → this employee's checklist for the current shift
 *   POST employee_id + task_<no> + reason → Submissions + Task Details, then Confirm.html
 * The server decides shift and shift date from its own clock; the page sends only an ID and ticks.
 * Until PINs exist, anyone who knows an employee ID can submit for that person (README → Known limits).
 */

var NOT_FOUND_MSG = 'ID not found. Please check with your supervisor.';
var BLOCKED_MSG = 'Too many attempts. Please try again shortly.';

function doGet(e) {
  try {
    var tpl = HtmlService.createTemplateFromFile('Page');
    tpl.d = { prefill: String((e && e.parameter && e.parameter.e) || '').slice(0, MAX_ID_LENGTH), action: webAppUrl_() };
    return page_(tpl.evaluate());
  } catch (err) {
    console.error('doGet: ' + err.stack);
    return messagePage_('Something went wrong', 'Please try the link again in a few minutes.');
  }
}

/** Called from the page. Returns only name + designation: never phone, manager or any other employee. */
function lookupEmployee(id) {
  return lookupResult_(id, readTable_(TAB.EMPLOYEES), new Date());
}

function lookupResult_(id, employees, now) {
  var r = findEmployee_(id, employees, now);
  return r.emp ? { found: true, name: r.emp.name, designation: r.emp.designation } : r.fail;
}

/** Called from the page after "Yes". */
function loadChecklist(id) {
  var now = new Date();
  var r = findEmployee_(id, readTable_(TAB.EMPLOYEES), now);
  if (!r.emp) return r.fail;
  var ctx = contextForEmployee_(r.emp, now);
  return {
    found: true,
    name: r.emp.name,
    designation: r.emp.designation,
    shift: ctx.shiftRow.shift,
    date: displayDate_(ctx.shiftDate),
    deadline: fmt_(ctx.deadline, 'dd MMM, HH:mm'),
    generic: ctx.checklist.source === 'generic',
    tasks: ctx.checklist.tasks
  };
}

function doPost(e) {
  try {
    var p = (e && e.parameter) || {};
    var now = new Date();
    var r = findEmployee_(p.employee_id, readTable_(TAB.EMPLOYEES), now, p.pin);
    if (!r.emp) return messagePage_(r.fail.blocked ? 'Please wait' : 'ID not found', r.fail.message);
    var ctx = contextForEmployee_(r.emp, now);

    var states = {}, missing = 0;
    ctx.checklist.tasks.forEach(function (t) {
      var v = p['task_' + t.task_no];
      if (TASK_STATES.indexOf(v) >= 0) states[t.task_no] = v; else missing++;
    });
    if (missing) return messagePage_('Checklist incomplete', 'Please go back, open the checklist again and mark every task as Done, Not done or NA.');

    var hasNotDone = Object.keys(states).some(function (k) { return states[k] === 'Not done'; });
    var reason = hasNotDone ? String(p.reason || '').trim().slice(0, 500) : '';

    var rec = recordSubmission_(ctx.emp, ctx.shiftRow, ctx.shiftDate, ctx.checklist, states, reason, now);
    if (flag_('send_confirmation')) {
      sendWhatsApp_(ctx.emp.whatsapp, 'activity_sheet_received', receivedParams_(ctx.emp, ctx.shiftRow, rec.score), ctx.emp.employee_id);
    }

    var tpl = HtmlService.createTemplateFromFile('Confirm');
    tpl.d = { name: ctx.emp.name, shift: ctx.shiftRow.shift, date: displayDate_(ctx.shiftDate), score: rec.score, updated: rec.updated };
    return page_(tpl.evaluate());
  } catch (err) {
    console.error('doPost: ' + err.stack);
    return messagePage_('Not saved', 'Your checklist could not be saved. Please go back and press Submit again.');
  }
}

// ── Lookup, auth hook, rate guard ────────────────────────────────────────

function normId_(id) { return String(id === null || id === undefined ? '' : id).trim().toUpperCase(); }

/**
 * → { emp } or { fail: { found: false, message[, blocked] } }.
 * Unknown, inactive and failed-auth all return the same generic result.
 */
function findEmployee_(rawId, employees, now, secret) {
  if (isRateLimited_(now)) {
    noteBlocked_(now);
    return { fail: { found: false, blocked: true, message: BLOCKED_MSG } };
  }
  var id = normId_(rawId);
  var emp = id && id.length <= MAX_ID_LENGTH
    ? employees.filter(function (e) { return normId_(e.employee_id) === id && isYes_(e.active); })[0]
    : null;
  if (!emp || !verifyUser_(emp.employee_id, secret)) {
    recordFailedLookup_(now);
    return { fail: { found: false, message: NOT_FOUND_MSG } };
  }
  return { emp: emp };
}

/**
 * Auth hook for per-user PINs (not built yet).
 * require_pin FALSE → everyone passes. TRUE → fails closed until a check against
 * Employees.pin_hash is written here.
 */
function verifyUser_(employeeId, secret) {
  if (!flag_('require_pin')) return true;
  return false; // TODO(pin): compare a hash of `secret` with this employee's pin_hash
}

function rateCache_() { return RATE_CACHE_OVERRIDE_ || CacheService.getScriptCache(); }

function rateKey_(now) { return 'lookupfail:' + fmt_(now, 'yyyyMMddHHmm'); }

function isRateLimited_(now) { return Number(rateCache_().get(rateKey_(now)) || 0) >= LOOKUP_FAIL_CAP; }

/** ponytail: get+put is not atomic, so a burst may undercount a little; fine for a light guard. */
function recordFailedLookup_(now) {
  var cache = rateCache_(), key = rateKey_(now);
  cache.put(key, String(Number(cache.get(key) || 0) + 1), 120);
}

/** One Trigger Log row per blocked minute. The typed ID is never stored. */
function noteBlocked_(now) {
  var cache = rateCache_(), key = rateKey_(now) + ':logged';
  if (cache.get(key)) return;
  cache.put(key, '1', 120);
  logTrigger_('rateLimit', '', 'ID lookups paused for ' + fmt_(now, 'HH:mm') + ' after ' + LOOKUP_FAIL_CAP + ' failed lookups in a minute');
}

// ── Shift context and the submission upsert ──────────────────────────────

/** Shift from the employee record, shift date from the server clock (C after midnight → previous date). */
function contextForEmployee_(emp, now) {
  var shiftRow = shiftRow_(shiftOf_(emp));
  var shiftDate = shiftDateAt_(shiftRow, now);
  return {
    emp: emp,
    shiftRow: shiftRow,
    shiftDate: shiftDate,
    deadline: deadlineAt_(shiftRow, shiftDate),
    checklist: resolveTasks_(readTable_(TAB.CHECKLISTS), emp.designation, shiftRow.shift, shiftDate)
  };
}

/**
 * Scores and upserts one submission. One row per employee + shift date:
 * a resubmission or a system "Not submitted" row is overwritten, never duplicated.
 * Status comes from `now` (server clock) only.
 */
function recordSubmission_(emp, shiftRow, shiftDate, checklist, states, reason, now) {
  var deadline = deadlineAt_(shiftRow, shiftDate);
  var score = scoreSubmission_(checklist.tasks, states, now, deadline);
  var row = {
    employee_id: emp.employee_id, name: emp.name, designation: emp.designation, date: shiftDate, shift: shiftRow.shift,
    deadline: fmt_(deadline, 'yyyy-MM-dd HH:mm'), submitted_at: fmt_(now, 'yyyy-MM-dd HH:mm:ss'),
    status: score.status, minutes_late: score.minutes_late, tasks_done: score.tasks_done, tasks_total: score.tasks_total,
    completion_pct: score.completion_pct === null ? '' : score.completion_pct, not_done_list: score.not_done_list,
    reason: reason, source: 'web', checklist_source: checklist.source
  };
  var details = checklist.tasks.map(function (t) {
    return { date: shiftDate, shift: shiftRow.shift, employee_id: emp.employee_id, task_no: t.task_no, task: t.task, status: states[t.task_no] };
  });

  return withLock_(function () {
    var existing = readTable_(TAB.SUBMISSIONS).filter(function (r) { return r.employee_id === emp.employee_id && r.date === shiftDate; })[0];
    var at = fmt_(now, 'HH:mm');
    if (existing) {
      var note = existing.status === STATUS.MISSED
        ? 'Replaced system Not submitted row at ' + at
        : 'Resubmitted at ' + at + ' (was ' + existing.status + ')';
      row.notes = existing.notes ? existing.notes + '; ' + note : note;
      updateRow_(TAB.SUBMISSIONS, existing._row, row);
    } else {
      row.notes = '';
      appendRows_(TAB.SUBMISSIONS, [row]);
    }
    // ponytail: full scan of Task Details on each save; archive old rows yearly if this gets slow.
    var old = readTable_(TAB.TASK_DETAILS)
      .filter(function (r) { return r.employee_id === emp.employee_id && r.date === shiftDate; })
      .map(function (r) { return r._row; });
    deleteRows_(TAB.TASK_DETAILS, old);
    appendRows_(TAB.TASK_DETAILS, details);
    return { score: score, updated: !!existing };
  });
}

// ── Pages ────────────────────────────────────────────────────────────────

function page_(output) {
  return output.setTitle('Activity checklist').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function messagePage_(title, message) {
  var tpl = HtmlService.createTemplate(
    '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:system-ui,Arial,sans-serif;margin:0;padding:24px;font-size:18px;line-height:1.5;color:#111;background:#f4f4f4}' +
    'h1{font-size:24px}</style></head><body><h1><?= title ?></h1><p><?= message ?></p></body></html>');
  tpl.title = title;
  tpl.message = message;
  return page_(tpl.evaluate());
}
