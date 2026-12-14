/**
 * The three scheduled handlers. Each accepts either a trigger event (planted by
 * scheduleToday) or explicit arguments for a manual run from the editor:
 *   sendReminders('A', '2026-12-14')
 * Without a date, a manual run uses the current shift date (C at 06:15 → yesterday).
 */

function sendReminders(a, b) {
  var run = runArgs_('sendReminders', a, b);
  if (!run) return;
  var shiftRow = shiftRow_(run.shift);
  var emps = employeesOnShift_(readTable_(TAB.EMPLOYEES), shiftRow.shift, run.shiftDate);
  var sent = remindEmployees_(emps, shiftRow, run.shiftDate);
  logTrigger_('sendReminders', shiftRow.shift, run.shiftDate + ': ' + sent + '/' + emps.length + ' sent or logged');
}

function sendFollowups(a, b) {
  var run = runArgs_('sendFollowups', a, b);
  if (!run) return;
  var shiftRow = shiftRow_(run.shift);
  var employees = readTable_(TAB.EMPLOYEES);
  var emps = employeesOnShift_(employees, shiftRow.shift, run.shiftDate);
  var missed = recordMisses_(emps, shiftRow, run.shiftDate);

  var copyManager = flag_('copy_manager_on_followup');
  var managers = copyManager ? readTable_(TAB.MANAGERS) : [];
  missed.forEach(function (emp) {
    var params = overdueParams_(emp, shiftRow, run.shiftDate);
    sendWhatsApp_(emp.whatsapp, 'activity_sheet_overdue', params, emp.employee_id);
    if (!copyManager) return;
    var mgr = resolveManager_(emp.reporting_manager, emp, managers, employees);
    if (mgr) sendWhatsApp_(mgr.whatsapp, 'activity_sheet_overdue', params, emp.employee_id);
    else logNotSent_(emp.employee_id, 'activity_sheet_overdue', params, 'manager_not_found');
  });
  logTrigger_('sendFollowups', shiftRow.shift, run.shiftDate + ': ' + missed.length + ' of ' + emps.length + ' not submitted');
}

function sendSummary(a, b) {
  var run = runArgs_('sendSummary', a, b);
  if (!run) return;
  var shiftRow = shiftRow_(run.shift);
  var rows = readTable_(TAB.SUBMISSIONS).filter(function (r) {
    return r.date === run.shiftDate && normText_(r.shift) === normText_(shiftRow.shift);
  });
  var counts = { onTime: 0, late: 0, missed: 0 };
  var pcts = [];
  rows.forEach(function (r) {
    if (r.status === STATUS.ON_TIME) counts.onTime++;
    else if (r.status === STATUS.LATE) counts.late++;
    else if (r.status === STATUS.MISSED) counts.missed++;
    if (r.status !== STATUS.MISSED && r.completion_pct !== '') pcts.push(Number(r.completion_pct));
  });
  var avg = pcts.length ? Math.round(pcts.reduce(function (s, p) { return s + p; }, 0) / pcts.length) + '%' : 'n/a';
  // Names of late / missing employees stay in the Submissions tab; the link points there.
  var params = summaryParams_(shiftRow.shift, run.shiftDate, counts, avg, SpreadsheetApp.getActive().getUrl());

  var managers = readTable_(TAB.MANAGERS).filter(function (m) { return coversShift_(m.shifts, shiftRow.shift); });
  managers.forEach(function (m) { sendWhatsApp_(m.whatsapp, 'activity_shift_summary', params, ''); });
  logTrigger_('sendSummary', shiftRow.shift, run.shiftDate + ': on time ' + counts.onTime + ', late ' + counts.late +
    ', not submitted ' + counts.missed + ', avg ' + avg + ' → ' + managers.length + ' managers');
}

// ── Pieces, split out so Tests.gs can drive them with fake employees ────

/** @return number of employees processed. Never stops on one bad row. */
function remindEmployees_(emps, shiftRow, shiftDate) {
  var n = 0;
  emps.forEach(function (emp) {
    try {
      sendWhatsApp_(emp.whatsapp, 'activity_sheet_reminder', reminderParams_(emp, shiftRow, shiftDate), emp.employee_id);
      n++;
    } catch (err) {
      logNotSent_(emp.employee_id, 'activity_sheet_reminder', [], String(err.message).slice(0, 300));
    }
  });
  return n;
}

/** Under the lock: find who has no row for this shift date, write their Not submitted rows. */
function recordMisses_(emps, shiftRow, shiftDate) {
  return withLock_(function () {
    var has = {};
    readTable_(TAB.SUBMISSIONS).forEach(function (r) { if (r.date === shiftDate) has[r.employee_id] = true; });
    var missed = emps.filter(function (e) { return !has[e.employee_id]; });
    var checklists = readTable_(TAB.CHECKLISTS);
    var deadline = fmt_(deadlineAt_(shiftRow, shiftDate), 'yyyy-MM-dd HH:mm');
    var stamp = fmt_(new Date(), 'yyyy-MM-dd HH:mm');
    appendRows_(TAB.SUBMISSIONS, missed.map(function (e) {
      var list = resolveTasks_(checklists, e.designation, shiftRow.shift, shiftDate);
      return {
        employee_id: e.employee_id, name: e.name, designation: e.designation, date: shiftDate, shift: shiftRow.shift,
        deadline: deadline, submitted_at: '', status: STATUS.MISSED, minutes_late: '', tasks_done: '',
        tasks_total: list.tasks.length, completion_pct: '', not_done_list: '', reason: '', source: 'system',
        checklist_source: list.source, notes: 'Recorded by follow-up at ' + stamp
      };
    }));
    return missed;
  });
}

function normPerson_(s) { return String(s || '').toLowerCase().replace(/^\s*mr\.?\s*/, '').replace(/[^a-z0-9]/g, ''); }

/**
 * reporting_manager → { name, whatsapp } or null.
 * Order: Managers name or role, then one Employees name or designation
 * (several matches → the one on the same shift).
 */
function resolveManager_(ref, emp, managers, employees) {
  var key = normPerson_(ref);
  if (!key) return null;
  var m = managers.filter(function (x) { return normPerson_(x.name) === key || normPerson_(x.role) === key; })[0];
  if (m) return { name: m.name, whatsapp: m.whatsapp };
  var e = employees.filter(function (x) {
    return x.employee_id !== emp.employee_id && isYes_(x.active) && (normPerson_(x.name) === key || normPerson_(x.designation) === key);
  });
  if (e.length > 1) e = e.filter(function (x) { return shiftOf_(x) === shiftOf_(emp); });
  return e.length === 1 ? { name: e[0].name, whatsapp: e[0].whatsapp } : null;
}

/** "All shifts", "All", blank → every shift. Otherwise a list like "A, B, General". */
function coversShift_(text, shift) {
  var t = normText_(text);
  if (!t || /\ball\b/.test(t)) return true;
  return t.split(/\s*[,;\/]\s*/).map(function (x) { return x.replace(/\s*shifts?$/, ''); }).indexOf(normText_(shift)) >= 0;
}
