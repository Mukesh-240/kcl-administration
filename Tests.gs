/**
 * Run runAllTests() from the editor (View → Logs / Execution log).
 * Each test logs PASS or FAIL. Tests 6–8 and 10 write rows for employee ids
 * starting "TEST-" and delete them afterwards. They need the tabs to exist
 * (run createAllTabs() or seedFromCsv() first); test 13 also needs the C row in
 * Shifts. Nothing is ever sent: every test forces dry_run = TRUE, and the rate
 * limiter runs against an in-memory cache, never the real CacheService.
 */

var T_GENERAL = { shift: 'General', start: '09:00', end: '17:30', deadline: '18:00', crosses_midnight: 'N' };
var T_C = { shift: 'C', start: '22:00', end: '06:00', deadline: '06:30', crosses_midnight: 'Y' };
var T_TASKS = { source: 'designation', tasks: [{ task_no: '1', task: 'Test task one' }, { task_no: '2', task: 'Test task two' }] };
var T_PEOPLE = [
  { employee_id: 'TEST-ACT', name: 'Test Active', designation: 'Tester', whatsapp: '919000000000', reporting_manager: 'GM', active: 'Y', pin_hash: '' },
  { employee_id: 'TEST-OFF', name: 'Test Inactive', designation: 'Tester', whatsapp: '919000000001', reporting_manager: 'GM', active: 'N', pin_hash: '' }
];

/** In-memory { get, put }. TTL is ignored: the limiter keys are per-minute anyway. */
function mockCache_() {
  var store = {};
  return { get: function (k) { return store.hasOwnProperty(k) ? store[k] : null; }, put: function (k, v) { store[k] = String(v); } };
}

function runAllTests() {
  var tests = [test01_deadlineBoundary, test02_cShiftDate, test03_allNaNoDivideByZero, test04_weeklyFrequency,
    test05_unknownIdGeneric, test06_resubmitAfterDeadlineSameRowLate, test07_overwritesNotSubmitted, test08_blankPhoneSkipped,
    test09_genericChecklist, test10_dryRunNoFetch, test11_inactiveIdGeneric, test12_validIdNameAndDesignationOnly,
    test13_cShiftAfterMidnightPreviousDate, test14_rateLimitTripsAndRecovers];
  var passed = 0;
  var triggerLogStart = sheet_(TAB.TRIGGER_LOG).getLastRow();
  CONFIG_OVERRIDE_ = { dry_run: 'TRUE', send_confirmation: 'FALSE', require_pin: 'FALSE' };
  RATE_CACHE_OVERRIDE_ = mockCache_();
  try {
    tests.forEach(function (fn) {
      var ok;
      try { ok = fn(); } catch (err) { ok = false; console.log('FAIL ' + fn.name + ' threw: ' + err.stack); }
      if (ok) passed++;
    });
  } finally {
    CONFIG_OVERRIDE_ = null;
    RATE_CACHE_OVERRIDE_ = null;
    cleanupTestRows_(triggerLogStart);
  }
  console.log(passed + ' / ' + tests.length + ' tests passed');
  return passed === tests.length;
}

function check_(name, cond, detail) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !detail ? '' : ' — ' + detail));
  return !!cond;
}

function test01_deadlineBoundary() {
  var dl = parseDT_('2026-12-14', '18:00');
  var at = statusFor_(dl, dl);
  var after = statusFor_(new Date(dl.getTime() + 1000), dl);
  var before = statusFor_(new Date(dl.getTime() - 60000), dl);
  return check_('01 exactly at deadline is On time, 1s after is Late',
    at.status === STATUS.ON_TIME && at.minutes_late === 0 &&
    after.status === STATUS.LATE && after.minutes_late === 1 &&
    before.status === STATUS.ON_TIME && before.minutes_late === 0,
    JSON.stringify([at, after, before]));
}

function test02_cShiftDate() {
  var at = parseDT_('2026-12-15', '06:15');
  var shiftDate = shiftDateAt_(T_C, at);
  var deadline = deadlineAt_(T_C, shiftDate);
  var st = statusFor_(at, deadline);
  return check_('02 C shift at 06:15 belongs to the previous day and is On time',
    shiftDate === '2026-12-14' && fmt_(deadline, 'yyyy-MM-dd HH:mm') === '2026-12-15 06:30' && st.status === STATUS.ON_TIME,
    shiftDate + ' / ' + fmt_(deadline, 'yyyy-MM-dd HH:mm') + ' / ' + st.status);
}

function test03_allNaNoDivideByZero() {
  var s = scoreSubmission_(T_TASKS.tasks, { '1': 'NA', '2': 'NA' }, new Date(), new Date());
  return check_('03 all NA gives no NaN and no crash',
    s.completion_pct === null && s.tasks_done === 0 && s.na_count === 2 && s.tasks_total === 2, JSON.stringify(s));
}

function test04_weeklyFrequency() {
  var rows = [{ designation: 'X', task_no: '1', task: 'w', frequency: 'Weekly', applies_to_shifts: 'All' },
              { designation: 'X', task_no: '2', task: 'd', frequency: 'Daily', applies_to_shifts: 'All' }];
  var tue = resolveTasks_(rows, 'X', 'A', '2026-12-15').tasks.length;
  var mon = resolveTasks_(rows, 'X', 'A', '2026-12-14').tasks.length;
  return check_('04 Weekly excluded Tuesday, included Monday', tue === 1 && mon === 2, 'tue=' + tue + ' mon=' + mon);
}

function test05_unknownIdGeneric() {
  var r = lookupResult_('NO-SUCH-ID', T_PEOPLE, new Date());
  return check_('05 unknown ID returns the generic not-found result and no data',
    JSON.stringify(r) === JSON.stringify({ found: false, message: NOT_FOUND_MSG }), JSON.stringify(r));
}

function test06_resubmitAfterDeadlineSameRowLate() {
  var emp = { employee_id: 'TEST-DUP', name: 'Test Dup', designation: 'Tester' };
  var t1 = parseDT_('2026-12-14', '17:00'), t2 = parseDT_('2026-12-14', '18:20');
  recordSubmission_(emp, T_GENERAL, '2026-12-14', T_TASKS, { '1': 'Done', '2': 'Done' }, '', t1);
  var second = recordSubmission_(emp, T_GENERAL, '2026-12-14', T_TASKS, { '1': 'Done', '2': 'Not done' }, 'x', t2);
  var rows = testSubs_('TEST-DUP');
  var details = readTable_(TAB.TASK_DETAILS).filter(function (r) { return r.employee_id === 'TEST-DUP'; });
  return check_('06 resubmitting after the deadline updates the same row and sets Late',
    rows.length === 1 && second.updated && rows[0].status === STATUS.LATE && rows[0].minutes_late === '20' &&
    /Resubmitted at 18:20 \(was On time\)/.test(rows[0].notes) && details.length === 2,
    'rows=' + rows.length + ' details=' + details.length + ' notes=' + (rows[0] && rows[0].notes));
}

function test07_overwritesNotSubmitted() {
  var emp = { employee_id: 'TEST-MISS', name: 'Test Miss', designation: 'Tester', active: 'Y' };
  recordMisses_([emp], T_GENERAL, '2026-12-14');
  var before = testSubs_('TEST-MISS');
  recordSubmission_(emp, T_GENERAL, '2026-12-14', T_TASKS, { '1': 'Done', '2': 'Done' }, '', parseDT_('2026-12-14', '18:30'));
  var after = testSubs_('TEST-MISS');
  return check_('07 submission after Not submitted overwrites it',
    before.length === 1 && before[0].status === STATUS.MISSED && before[0].source === 'system' &&
    after.length === 1 && after[0].status === STATUS.LATE && after[0].source === 'web' && after[0].minutes_late === '30',
    'before=' + JSON.stringify(before) + ' after=' + JSON.stringify(after));
}

function test08_blankPhoneSkipped() {
  var emps = [{ employee_id: 'TEST-BLANK', name: 'Blank', whatsapp: '' },
              { employee_id: 'TEST-OK', name: 'Ok', whatsapp: '919000000000' }];
  var n = remindEmployees_(emps, T_GENERAL, '2026-12-14');
  var log = readTable_(TAB.MESSAGE_LOG);
  var blank = log.filter(function (r) { return r.employee_id === 'TEST-BLANK'; }).pop();
  var ok = log.filter(function (r) { return r.employee_id === 'TEST-OK'; }).pop();
  return check_('08 blank phone skipped and logged, run continues',
    n === 2 && blank && blank.result === 'SKIPPED' && blank.error === 'blank_number' && ok && ok.result === 'DRY_RUN' &&
    JSON.parse(ok.params_json).length === 4,
    JSON.stringify([blank, ok]));
}

function test09_genericChecklist() {
  var res = resolveTasks_([{ designation: 'PPC', task_no: '1', task: 'x', frequency: 'Daily', applies_to_shifts: 'All' }], 'TRAINEE', 'A', '2026-12-14');
  return check_('09 designation with no checklist gets the generic 5-row list',
    res.source === 'generic' && res.tasks.length === 5 && res.tasks[0].task === GENERIC_TASKS[0]);
}

function test10_dryRunNoFetch() {
  var calls = 0, real = WA_HTTP.fetch;
  WA_HTTP.fetch = function () { calls++; throw new Error('network must not be called in DRY_RUN'); };
  try {
    var r = sendWhatsApp_('919000000000', 'activity_sheet_reminder', ['a', 'b', 'c', 'd', 'e'], 'TEST-DRY');
    return check_('10 DRY_RUN makes no UrlFetchApp call', calls === 0 && r.result === 'DRY_RUN', 'calls=' + calls + ' result=' + r.result);
  } finally {
    WA_HTTP.fetch = real;
  }
}

function test11_inactiveIdGeneric() {
  var r = lookupResult_('TEST-OFF', T_PEOPLE, new Date());
  return check_('11 inactive employee returns the same generic result',
    JSON.stringify(r) === JSON.stringify({ found: false, message: NOT_FOUND_MSG }), JSON.stringify(r));
}

function test12_validIdNameAndDesignationOnly() {
  var r = lookupResult_('  test-act ', T_PEOPLE, new Date()); // trimmed, case-insensitive
  return check_('12 valid ID returns name and designation only',
    JSON.stringify(Object.keys(r).sort()) === '["designation","found","name"]' && r.name === 'Test Active' && r.designation === 'Tester',
    JSON.stringify(r));
}

function test13_cShiftAfterMidnightPreviousDate() {
  var emp = { employee_id: 'TEST-C', name: 'Test C', designation: 'Tester', shift_type: 'Rotating', current_shift: 'C', active: 'Y' };
  var now = parseDT_('2026-12-15', '01:30');
  var ctx = contextForEmployee_(emp, now);
  var states = {};
  ctx.checklist.tasks.forEach(function (t) { states[t.task_no] = 'Done'; });
  recordSubmission_(emp, ctx.shiftRow, ctx.shiftDate, ctx.checklist, states, '', now);
  var rows = testSubs_('TEST-C');
  return check_('13 C-shift submission at 01:30 maps to the previous date',
    ctx.shiftRow.shift === 'C' && rows.length === 1 && rows[0].date === '2026-12-14' && rows[0].status === STATUS.ON_TIME,
    JSON.stringify(rows));
}

function test14_rateLimitTripsAndRecovers() {
  var saved = RATE_CACHE_OVERRIDE_;
  RATE_CACHE_OVERRIDE_ = mockCache_();
  try {
    var t0 = parseDT_('2026-12-14', '10:00');
    for (var i = 0; i < LOOKUP_FAIL_CAP; i++) lookupResult_('BAD-' + i, T_PEOPLE, t0);
    var blocked = lookupResult_('TEST-ACT', T_PEOPLE, t0);            // even a valid ID waits
    var later = lookupResult_('TEST-ACT', T_PEOPLE, new Date(t0.getTime() + 60000));
    var logged = readTable_(TAB.TRIGGER_LOG).filter(function (r) { return r['function'] === 'rateLimit'; }).pop();
    return check_('14 rate limit trips after ' + LOOKUP_FAIL_CAP + ' failures and recovers a minute later',
      blocked.blocked === true && blocked.found === false && later.found === true &&
      logged && logged.note.indexOf('BAD-') < 0 && logged.note.indexOf('TEST-') < 0,
      JSON.stringify([blocked, later, logged]));
  } finally {
    RATE_CACHE_OVERRIDE_ = saved;
  }
}

function testSubs_(id) { return readTable_(TAB.SUBMISSIONS).filter(function (r) { return r.employee_id === id; }); }

function cleanupTestRows_(triggerLogStart) {
  [TAB.SUBMISSIONS, TAB.TASK_DETAILS, TAB.MESSAGE_LOG].forEach(function (name) {
    try {
      deleteRows_(name, readTable_(name).filter(function (r) { return /^TEST-/.test(r.employee_id); }).map(function (r) { return r._row; }));
    } catch (err) { console.log('cleanup ' + name + ': ' + err.message); }
  });
  try { // rate-limit rows written by test 14
    deleteRows_(TAB.TRIGGER_LOG, readTable_(TAB.TRIGGER_LOG)
      .filter(function (r) { return r._row > triggerLogStart && r['function'] === 'rateLimit'; })
      .map(function (r) { return r._row; }));
  } catch (err) { console.log('cleanup Trigger Log: ' + err.message); }
}
