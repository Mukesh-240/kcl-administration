/**
 * Two-layer schedule, no polling.
 *   Layer 1: daily trigger ~00:30 → scheduleToday()   (loose timing is fine)
 *            daily trigger ~01:00 → safetyNet()       (re-plants only if 00:30 didn't)
 *   Layer 2: scheduleToday() plants precise one-off .at() triggers for
 *            sendReminders / sendFollowups / sendSummary.
 * Apps Script can't pass arguments to a trigger, so each one-off trigger's
 * { shift, shiftDate } is stored in Script Property RUN_<triggerUid>.
 * Budget: 2 daily + 12 one-off = 14 of the 20 allowed.
 */

var EVENTS = [
  { fn: 'sendReminders', time: function (s) { return s.reminder_at || hhmm_(toMinutes_(s.deadline) - Number(setting_('reminder_minutes_before') || 30)); } },
  { fn: 'sendFollowups', time: function (s) { return s.followup_at || hhmm_(toMinutes_(s.deadline) + Number(setting_('followup_minutes_after') || 10)); } },
  { fn: 'sendSummary', time: function (s) { return s.summary_at || hhmm_(toMinutes_(EVENTS[1].time(s)) + 5); } }
];

function installTriggers() {
  removeAllTriggers();
  ScriptApp.newTrigger('scheduleToday').timeBased().everyDays(1).atHour(0).nearMinute(30).create();
  ScriptApp.newTrigger('safetyNet').timeBased().everyDays(1).atHour(1).nearMinute(0).create();
  logTrigger_('installTriggers', '', 'daily scheduleToday ~00:30, safetyNet ~01:00');
  scheduleToday(); // plant the rest of today right away
}

function removeAllTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  clearRunProps_();
}

function scheduleToday() {
  withLock_(function () {
    var now = new Date();
    var today = fmt_(now, 'yyyy-MM-dd');
    clearPlannedTriggers_();
    var holidays = holidaySet_();
    var props = PropertiesService.getScriptProperties();
    var planned = 0, notes = [];

    readTable_(TAB.SHIFTS).forEach(function (s) {
      // An event firing today can belong to a shift that started yesterday (C shift).
      [addDays_(today, -1), today].forEach(function (shiftDate) {
        var fires = EVENTS.map(function (ev) { return { fn: ev.fn, at: shiftTime_(s, shiftDate, ev.time(s)) }; })
          .filter(function (x) { return fmt_(x.at, 'yyyy-MM-dd') === today; });
        if (!fires.length) return;
        if (holidays[shiftDate]) { notes.push(s.shift + ' ' + shiftDate + ': holiday'); return; }
        if (!dayAllowed_(s.days, shiftDate)) { notes.push(s.shift + ' ' + shiftDate + ': not a shift day'); return; }
        fires.forEach(function (x) {
          var when = fmt_(x.at, 'HH:mm');
          if (x.at <= now) { logTrigger_(x.fn, s.shift, 'skipped, ' + when + ' already passed (shift date ' + shiftDate + ')'); return; }
          var trig = ScriptApp.newTrigger(x.fn).timeBased().at(x.at).create();
          props.setProperty(RUN_PREFIX + trig.getUniqueId(), JSON.stringify({ fn: x.fn, shift: s.shift, shiftDate: shiftDate }));
          logTrigger_(x.fn, s.shift, 'planned ' + today + ' ' + when + ' for shift date ' + shiftDate);
          planned++;
        });
      });
    });
    // safetyNet() looks for this row.
    logTrigger_('scheduleToday', '', 'planned ' + planned + ' for ' + today + (notes.length ? '; ' + notes.join('; ') : ''));
  });
}

/** Runs ~01:00. Re-plants only if scheduleToday left no record for today. Not a poll: once a day. */
function safetyNet() {
  var today = fmt_(new Date(), 'yyyy-MM-dd');
  var ran = readTable_(TAB.TRIGGER_LOG).some(function (r) {
    return r['function'] === 'scheduleToday' && String(r.timestamp).slice(0, 10) === today;
  });
  if (ran) return;
  logTrigger_('safetyNet', '', 'no scheduleToday record for ' + today + ', re-running');
  scheduleToday();
}

/**
 * Handler arguments: from a trigger event (look up RUN_<uid>, then clean up)
 * or from a manual call (shift, optional shiftDate; defaults to the current shift date).
 */
function runArgs_(fn, a, b) {
  if (a && typeof a === 'object') {
    var uid = a.triggerUid;
    var props = PropertiesService.getScriptProperties();
    var raw = uid ? props.getProperty(RUN_PREFIX + uid) : null;
    if (uid) { props.deleteProperty(RUN_PREFIX + uid); deleteTriggerByUid_(uid); }
    if (!raw) { logTrigger_(fn, '', 'no pending run for trigger ' + uid + ', nothing done'); return null; }
    var run = JSON.parse(raw);
    return { shift: run.shift, shiftDate: run.shiftDate };
  }
  if (!a) throw new Error(fn + '(shift, shiftDate): shift is required, e.g. ' + fn + '("A", "2026-12-14")');
  return { shift: a, shiftDate: b || shiftDateAt_(shiftRow_(a), new Date()) };
}

function shiftRow_(name) {
  var row = readTable_(TAB.SHIFTS).filter(function (s) { return normText_(s.shift) === normText_(name); })[0];
  if (!row) throw new Error('Shift "' + name + '" is not in the Shifts tab');
  return row;
}

/** Holidays.date accepts yyyy-MM-dd, dd/MM/yyyy or dd-MM-yyyy. */
function holidaySet_() {
  var set = {};
  readTable_(TAB.HOLIDAYS).forEach(function (h) {
    var d = String(h.date).trim(), m;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) set[d] = true;
    else if ((m = d.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/))) set[m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2)] = true;
  });
  return set;
}

function clearPlannedTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (HANDLER_FNS.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  clearRunProps_();
}

function clearRunProps_() {
  var props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).forEach(function (k) { if (k.indexOf(RUN_PREFIX) === 0) props.deleteProperty(k); });
}

function deleteTriggerByUid_(uid) {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getUniqueId() === uid) ScriptApp.deleteTrigger(t); });
}
