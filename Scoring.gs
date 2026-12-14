/**
 * Pure functions: dates, shift resolution, task resolution, scoring.
 * No sheet access here, so Tests.gs can exercise them directly.
 * All dates are 'yyyy-MM-dd' strings, all times 'HH:mm', all in Asia/Kolkata.
 */

var DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
var KNOWN_FREQUENCIES = ['daily', 'per shift', 'weekly', 'monthly'];

// ── Date / time ──────────────────────────────────────────────────────────

function fmt_(date, pattern) { return Utilities.formatDate(date, TZ, pattern); }

function parseDT_(dateStr, hhmm) { return Utilities.parseDate(dateStr + ' ' + hhmm, TZ, 'yyyy-MM-dd HH:mm'); }

function addDays_(dateStr, n) {
  // IST has no DST, so 24h steps from noon are always exact.
  return fmt_(new Date(parseDT_(dateStr, '12:00').getTime() + n * 86400000), 'yyyy-MM-dd');
}

function dayName_(dateStr) { return DAY_NAMES[Number(fmt_(parseDT_(dateStr, '12:00'), 'u')) % 7]; }

function toMinutes_(hhmm) {
  var m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) throw new Error('Bad time "' + hhmm + '", expected HH:mm');
  return Number(m[1]) * 60 + Number(m[2]);
}

function hhmm_(minutes) {
  var m = ((minutes % 1440) + 1440) % 1440;
  return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);
}

function displayDate_(dateStr) { return fmt_(parseDT_(dateStr, '12:00'), 'dd MMM yyyy'); }

/**
 * The moment an HH:mm belongs to, for a shift that started on shiftDate.
 * On a midnight-crossing shift, any time earlier than the start is the next calendar day.
 */
function shiftTime_(shiftRow, shiftDate, hhmm) {
  var day = shiftDate;
  if (isYes_(shiftRow.crosses_midnight) && toMinutes_(hhmm) < toMinutes_(shiftRow.start)) day = addDays_(shiftDate, 1);
  return parseDT_(day, hhmm);
}

function deadlineAt_(shiftRow, shiftDate) { return shiftTime_(shiftRow, shiftDate, shiftRow.deadline); }

/** Which shift date a moment belongs to: C at 06:15 on the 15th → the 14th. */
function shiftDateAt_(shiftRow, now) {
  var today = fmt_(now, 'yyyy-MM-dd');
  if (isYes_(shiftRow.crosses_midnight) && toMinutes_(fmt_(now, 'HH:mm')) < toMinutes_(shiftRow.start)) return addDays_(today, -1);
  return today;
}

/** "Mon-Sat", "Mon,Wed,Fri", "All". Blank = every day. */
function dayAllowed_(daysText, dateStr) {
  var t = String(daysText || '').trim();
  if (!t || /^(all|daily)$/i.test(t)) return true;
  var day = DAY_NAMES.indexOf(dayName_(dateStr));
  return t.split(/\s*,\s*/).some(function (part) {
    var ends = part.split(/\s*-\s*/).map(function (p) { return dayIndex_(p); });
    if (ends.length === 1) return ends[0] === day;
    var a = ends[0], b = ends[1];
    return a <= b ? day >= a && day <= b : day >= a || day <= b; // wraps, e.g. Sat-Mon
  });
}

function dayIndex_(name) {
  var i = DAY_NAMES.map(function (d) { return d.toLowerCase(); }).indexOf(String(name).trim().slice(0, 3).toLowerCase());
  if (i < 0) throw new Error('Bad day name "' + name + '"');
  return i;
}

// ── Employees and shifts ─────────────────────────────────────────────────

function normText_(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); }

/** Rotating → current_shift if A/B/C, else General. Everyone else → General. */
function shiftOf_(emp) {
  if (normText_(emp.shift_type) === 'rotating') {
    var c = String(emp.current_shift || '').trim().toUpperCase();
    if (['A', 'B', 'C'].indexOf(c) >= 0) return c;
  }
  return 'General';
}

function isShiftFallback_(emp) {
  return normText_(emp.shift_type) === 'rotating' && shiftOf_(emp) === 'General';
}

/** weekly_off: blank = none; otherwise day names, comma separated. */
function isOffDay_(weeklyOff, dateStr) {
  var t = String(weeklyOff || '').trim();
  if (!t) return false;
  var day = dayName_(dateStr).toLowerCase();
  return t.split(/[\s,;\/]+/).some(function (d) { return d.slice(0, 3).toLowerCase() === day; });
}

function employeesOnShift_(employees, shift, shiftDate) {
  return employees.filter(function (e) {
    return isYes_(e.active) && e.employee_id && normText_(shiftOf_(e)) === normText_(shift) && !isOffDay_(e.weekly_off, shiftDate);
  });
}

// ── Tasks and scoring ────────────────────────────────────────────────────

function appliesToShift_(text, shift) {
  var t = normText_(text);
  if (!t || t === 'all') return true;
  return t.split(/\s*[,;\/]\s*/).indexOf(normText_(shift)) >= 0;
}

/** Daily / Per shift: always. Weekly: WEEKLY_DAY. Monthly: MONTHLY_DATE. Unknown: always (flagged in Setup Gaps). */
function frequencyApplies_(freq, dateStr) {
  var f = normText_(freq);
  if (f === 'weekly') return dayName_(dateStr) === WEEKLY_DAY;
  if (f === 'monthly') return Number(dateStr.slice(8, 10)) === MONTHLY_DATE;
  return true;
}

/** → { source: 'designation' | 'generic', tasks: [{ task_no, task }] } */
function resolveTasks_(checklistRows, designation, shift, shiftDate) {
  var key = normText_(designation);
  var mine = checklistRows.filter(function (r) { return normText_(r.designation) === key; });
  if (!mine.length) {
    return { source: 'generic', tasks: GENERIC_TASKS.map(function (t, i) { return { task_no: 'G' + (i + 1), task: t }; }) };
  }
  return {
    source: 'designation',
    tasks: mine
      .filter(function (r) { return appliesToShift_(r.applies_to_shifts, shift) && frequencyApplies_(r.frequency, shiftDate); })
      .map(function (r) { return { task_no: String(r.task_no), task: r.task }; })
  };
}

/** Inclusive: exactly at the deadline is on time. Late by any part of a minute counts as 1. */
function statusFor_(submittedAt, deadline) {
  var diff = submittedAt.getTime() - deadline.getTime();
  if (diff <= 0) return { status: STATUS.ON_TIME, minutes_late: 0 };
  return { status: STATUS.LATE, minutes_late: Math.ceil(diff / 60000) };
}

/** states: { task_no: 'Done' | 'Not done' | 'NA' }. completion_pct is null when every task is NA. */
function scoreSubmission_(tasks, states, submittedAt, deadline) {
  var done = 0, na = 0, notDone = [];
  tasks.forEach(function (t) {
    var s = states[t.task_no];
    if (s === 'Done') done++;
    else if (s === 'NA') na++;
    else notDone.push(t.task_no);
  });
  var denom = tasks.length - na;
  var st = statusFor_(submittedAt, deadline);
  return {
    status: st.status,
    minutes_late: st.minutes_late,
    tasks_done: done,
    tasks_total: tasks.length,
    na_count: na,
    completion_pct: denom > 0 ? Math.round(done * 100 / denom) : null,
    not_done_list: notDone.join(', ')
  };
}
