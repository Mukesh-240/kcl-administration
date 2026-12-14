// Runs kcl_bot.gs (with Structure.gs, whose helpers it uses) against an in-memory fake sheet, at fixed IST times.
// Meta is never called from here: dry run touches no network; live goes to a fake dashboard (UrlFetchApp) set per test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const plain = v => JSON.parse(JSON.stringify(v)); // vm objects have another realm's prototype
const ist = s => new Date(s.replace(' ', 'T') + ':00+05:30'); // 'yyyy-MM-dd HH:mm' IST -> Date
const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const formatDate = (d, _tz, f) => {
  const [day, time] = parts.format(d).split(' ');
  return f.replace('yyyy-MM-dd', day).replace('HH:mm:ss', time).replace('HH:mm', time.slice(0, 5));
};

const PEOPLE = ['employee_id', 'name', 'phone', 'designation', 'department', 'shift_type', 'current_shift', 'weekly_off',
  'night_eligible', 'reporting_manager', 'active', 'tab', 'updated_at'];

/**
 * employees: [id, shift, deadline, opts?] -> a Rotating person on that shift, role Tester (5 tasks, one checklist).
 * opts: { start, working_days, weekly_off, designation, active, shift_type, manager }.
 */
/**
 * server: (payload) => { code, body } | throws, standing in for the dashboard's /api/bot/send.
 * managers: extra Managers rows [title, login_email, phone, gets_summary, summary_shifts, active].
 */
function load(employees, { subs = [], responses = [], messages = [], holidays = [], reminders, settings = [], managers = [],
  props = {}, server = () => ({ code: 200, body: { status: 'accepted' } }), now, triggers = [], sheetId = 'COPY',
  openById = () => { throw new Error('openById: this test must not open another sheet'); } } = {}) {
  const tab = (rows, formUrl = '') => ({
    rows,
    getFormUrl: () => formUrl,
    getLastRow() { return this.rows.length; },
    getDataRange() { return { getValues: () => this.rows, getDisplayValues: () => this.rows.map(r => r.map(String)) }; },
    appendRow(a) { this.rows.push([...a]); },
    getRange(r) { return { setValues: v => { this.rows[r - 1] = [...v[0]]; } }; },
  });
  const shifts = new Map();
  employees.forEach(([, shift, deadline, o = {}]) => shifts.set(shift, [shift, o.start || '', deadline, '', o.working_days || 'All', 'Y']));
  const sheets = {
    People: tab([PEOPLE, ...employees.map(([id, shift, , o = {}]) => [id, 'Test ' + id, '910000000001', o.designation || 'Tester', 'Test',
      o.shift_type || 'Rotating', shift, o.weekly_off || '', 'Y', o.manager || 'M01', o.active || 'Y', '', ''])]),
    Shifts: tab([['shift', 'start', 'end', 'deadline', 'working_days', 'active'], ...shifts.values()]),
    Roles: tab([['role_id', 'name', 'active'], ['R001', 'Tester', 'Y']]),
    Checklists: tab([['checklist_id', 'name', 'active'], ['CL001', 'Tester checks', 'Y']]),
    Assignments: tab([['checklist_id', 'role_id', 'active'], ['CL001', 'R001', 'Y']]),
    // Stored out of order on purpose: the form (and scoring) follow `order`, not the row.
    Tasks: tab([['task_id', 'checklist_id', 'order', 'task', 'frequency', 'shifts', 'mandatory', 'active'],
      ...[5, 1, 2, 3, 4].map(n => [`T000${n}`, 'CL001', n, `Task ${n}, with a comma`, 'Daily', 'All', 'Y', 'Y'])]),
    Forms: tab([['role_id', 'role', 'form_id', 'fill_url', 'edit_url', 'prefill_url', 'tasks_hash', 'built_at'],
      ['R001', 'Tester', 'F1', 'https://fill', '', 'https://form?e={employee_id}', 'h', '']]),
    Holidays: tab([['date', 'name'], ...holidays]),
    'Form: Tester': tab([['Timestamp', 'Employee ID', 'Tester checks', 'Reason'], ...responses], 'https://docs.google.com/forms/d/F1/edit'),
    Submissions: tab([['employee_id', 'date', 'shift', 'tasks_done', 'tasks_total', 'submitted_at', 'source', 'status'], ...subs]),
    Responses: tab([['timestamp', 'employee_id', 'designation', 'shift_date', 'tasks_done', 'tasks_total', 'tasks_missed', 'reason', 'form']]),
    Messages: tab([['timestamp', 'employee_id', 'type', 'message', 'delivery_status', 'to', 'template', 'params', 'wamid', 'rule_id'], ...messages]),
    Managers: tab([['title', 'login_email', 'phone', 'gets_summary', 'summary_shifts', 'active'], ['M01', '', '919000000001', 'Y', 'All', 'Y'], ...managers]),
  };
  sheets.Settings = tab([['key', 'value'], ...settings]);
  if (reminders) sheets.Reminders = tab([['minutes', 'when', 'send_to', 'active', 'rule_id', 'template'], ...reminders.map(r => [...r, '', ''].slice(0, 6))]); // blank like a real sheet // absent: Structure's defaults
  let fetched = 0;
  const calls = [], mails = [], store = { ...props };
  // A fixed clock for plan(), which reads "now" itself. Explicit dates (new Date(x)) work as usual.
  const clock = { t: now };
  const Clock = now ? class extends Date { constructor(...a) { super(...(a.length ? a : [clock.t])); } static now() { return clock.t.getTime(); } } : Date;
  const trig = (h, kind) => ({ h, kind, getHandlerFunction: () => h });
  const ctx = {
    Date: Clock, console,
    ScriptApp: { getProjectTriggers: () => [...triggers], deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: h => ({ timeBased: () => ({ after: ms => ({ create: () => triggers.push({ ...trig(h, 'once'), at: (clock.t ?? new Date()).getTime() + ms }) }),
        everyHours: () => ({ create: () => triggers.push(trig(h, 'hourly')) }), everyMinutes: () => ({ create: () => triggers.push(trig(h, '5 min')) }) }),
        forSpreadsheet: () => ({ onFormSubmit: () => ({ create: () => triggers.push(trig(h, 'submit')) }) }) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { getActive: () => ({ getId: () => sheetId, getSheetByName: n => sheets[n] || null, getSheets: () => Object.values(sheets), setSpreadsheetTimeZone() {} }),
      openById },
    FormApp: { openById: () => ({ setAcceptingResponses() {} }) },
    Utilities: { formatDate, DigestAlgorithm: { MD5: 'md5' }, computeDigest: (_a, v) => [...createHash('md5').update(v).digest()],
      base64Encode: b => Buffer.from(b).toString('base64') },
    UrlFetchApp: { fetch: (url, o) => {
      fetched++;
      const payload = JSON.parse(o.payload);
      calls.push({ url, auth: o.headers.Authorization, payload });
      const r = server(payload);
      return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body) };
    } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => store[k] ?? null, setProperty: (k, v) => { store[k] = v; } }) },
    MailApp: { sendEmail: (to, subject, body) => mails.push({ to, subject, body }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@kcl.test' }) },
  };
  vm.createContext(ctx);
  for (const f of ['Structure.gs', 'kcl_bot.gs']) vm.runInContext(readFileSync(new URL('./' + f, import.meta.url), 'utf8'), ctx);
  // Moves the clock like real time: one-off runs that fall due fire (oldest first), then the 5-minute check runs.
  const tick = d => {
    clock.t = d;
    for (let t; (t = triggers.filter(x => x.h === 'runDue' && x.at <= d.getTime()).sort((x, y) => x.at - y.at)[0]);) {
      triggers.splice(triggers.indexOf(t), 1);
      clock.t = new Date(t.at); // a trigger runs at its own time
      ctx.runDue();
    }
    clock.t = d;
    ctx.quickBuild();
  };
  return { ctx, sheets, calls, mails, store, triggers, setNow: d => { clock.t = d; }, tick, fetched: () => fetched, subs: () => sheets.Submissions.rows.slice(1), msgs: () => sheets.Messages.rows.slice(1),
    resp: () => sheets.Responses.rows.slice(1) };
}
const ticks = (...n) => n.map(i => `${i}. Task ${i}, with a comma`).join(', '); // how Forms joins checkbox answers

test('bot shiftOf matches the dashboard rule (night 22:00-06:00, dated by start)', () => {
  const { ctx } = load([]);
  const at = t => { const s = ctx.shiftOf('06:00', t); return [s.date, s.left]; };
  assert.deepEqual(at('2026-12-13 23:00'), ['2026-12-13', 420]);
  assert.deepEqual(at('2026-12-14 00:00'), ['2026-12-13', 360]);
  assert.deepEqual(at('2026-12-14 02:00'), ['2026-12-13', 240]);
  assert.deepEqual(at('2026-12-14 05:59'), ['2026-12-13', 1]);
  assert.deepEqual(at('2026-12-14 06:01'), ['2026-12-13', -1]);
  assert.deepEqual(at('2026-12-14 22:00'), ['2026-12-14', 480]);
  assert.equal(ctx.shiftOf('6:00', '2026-12-14 02:00').date, '2026-12-13'); // sheet shows "6:00"
  // With a real start: General 09:00-17:30 is 8.5 h.
  const g = ctx.shiftOf('17:30', '2026-12-14 09:10', '09:00');
  assert.deepEqual([g.date, g.left], ['2026-12-14', 500]);
});

test('scoring: night submissions at 23:00 / midnight / 02:00 / 05:59 are On time, 06:01 is Late, all dated the 13th', () => {
  const cases = [['N1', '2026-12-13 23:00', 'On time'], ['N2', '2026-12-14 00:00', 'On time'], ['N3', '2026-12-14 02:00', 'On time'],
    ['N4', '2026-12-14 05:59', 'On time'], ['N5', '2026-12-14 06:01', 'Late']];
  const b = load(cases.map(([id]) => [id, 'Night', '06:00']), { responses: cases.map(([id, t]) => [ist(t), id, ticks(1, 2), '']) });
  b.ctx.scoreResponses();
  assert.deepEqual(b.subs().map(r => [r[0], r[1], r[3], r[5], r[6], r[7]]),
    cases.map(([id, t, status]) => [id, '2026-12-13', 2, t.slice(11), 'form', status]));
});

test('scoring: two checklists on one role -> ticks from both question columns count; switched-off parts drop out', () => {
  const b = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }], ['G2', 'General', '17:30', { start: '09:00', shift_type: 'General' }]]);
  b.sheets.Checklists.rows.push(['CL002', 'Safety walk', 'Y']);
  b.sheets.Assignments.rows.push(['CL002', 'R001', 'Y']);
  b.sheets.Tasks.rows.push(['T0006', 'CL002', 1, 'Fire exits clear', 'Daily', 'All', 'Y', 'Y'], ['T0007', 'CL001', 6, 'Old task', 'Daily', 'All', 'N', 'N']);
  const tab = b.sheets['Form: Tester'];
  tab.rows[0] = ['Timestamp', 'Employee ID', 'Tester checks', 'Safety walk', 'Reason'];
  tab.rows.push([ist('2026-12-14 09:10'), 'G1', ticks(1, 2), '6. Fire exits clear *', ''], [ist('2026-12-14 09:20'), 'G2', '', '', 'Sick']);
  b.ctx.scoreResponses();
  assert.deepEqual(b.subs().map(r => [r[0], r[3], r[4]]), [['G1', 3, 6], ['G2', 0, 6]]);
  assert.equal(b.resp()[0][6], 'T0003, T0004, T0005', 'missed by permanent task ID');

  b.sheets.Assignments.rows[2][2] = 'N'; // Safety walk taken off the role
  assert.equal(b.ctx.readEmployees()[0].tasks_total, 5);
  b.sheets.Roles.rows[1][2] = 'N'; // role switched off: no tasks, so no reminders or scoring
  assert.equal(b.ctx.readEmployees()[0].tracked, false);
});

test('scoring: task texts with commas count by task number; Responses gets missed tasks and the reason', () => {
  const b = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }]],
    { responses: [[ist('2026-12-14 09:10'), 'G1', ticks(1, 3), 'Truck late']] });
  b.ctx.scoreResponses();
  assert.deepEqual(b.subs(), [['G1', '2026-12-14', 'General', 2, 5, '09:10', 'form', 'On time']]); // 09:10 is today, not yesterday
  assert.deepEqual(b.resp(), [['2026-12-14 09:10', 'G1', 'Tester', '2026-12-14', 2, 5, 'T0002, T0004, T0005', 'Truck late', 'Tester', 'T0001, T0003']]);
  b.ctx.scoreResponses(); // a second run adds nothing
  assert.deepEqual([b.subs().length, b.resp().length], [1, 1]);
});

test('scoring: Evening employee after midnight is Late for the evening it started, replacing the bot\'s Not submitted row', () => {
  const b = load([['V1', 'Evening', '22:00']], {
    subs: [['V1', new Date('2026-12-13T00:00:00+05:30'), 'Evening', 0, '5', '', 'system', 'Not submitted']], // a real date cell
    responses: [[ist('2026-12-14 00:30'), 'V1', ticks(1), 'Bus late']],
  });
  b.ctx.scoreResponses();
  assert.deepEqual(b.subs(), [['V1', '2026-12-13', 'Evening', 1, 5, '00:30', 'form', 'Late']]);
});

test('reminders: night shift gets 30/15/5 before 06:00, never "Not submitted" before it ends, then one follow-up', () => {
  const b = load([['N1', 'Night', '06:00']]);
  for (const t of ['2026-12-13 23:00', '2026-12-14 00:00', '2026-12-14 02:00']) b.ctx.sendReminders(ist(t));
  assert.deepEqual([b.msgs().length, b.subs().length], [0, 0], 'nothing before 05:30');
  for (const t of ['2026-12-14 05:31', '2026-12-14 05:46', '2026-12-14 05:56', '2026-12-14 05:59', '2026-12-14 06:00']) b.ctx.sendReminders(ist(t));
  assert.deepEqual(b.msgs().map(m => [m[0], m[2], m[4]]), [
    ['2026-12-14 05:31', 'reminder_30', 'dry run'], ['2026-12-14 05:46', 'reminder_15', 'dry run'], ['2026-12-14 05:56', 'reminder_5', 'dry run']]);
  assert.equal(b.subs().length, 0, 'not marked at 05:59 or at 06:00 exactly');
  b.ctx.sendReminders(ist('2026-12-14 06:01'));
  assert.deepEqual(b.subs(), [['N1', '2026-12-13', 'Night', 0, 5, '', 'system', 'Not submitted']], 'marked at once');
  assert.equal(b.msgs().length, 3, 'no follow-up before +10');
  b.ctx.sendReminders(ist('2026-12-14 06:10'));
  b.ctx.sendReminders(ist('2026-12-14 07:00')); // a second run adds nothing
  assert.equal(b.subs().length, 1);
  assert.deepEqual(b.msgs().slice(3).map(m => [m[0], m[2], m[4]]),
    [['2026-12-14 06:10', 'followup_10', 'dry run'], ['2026-12-14 06:10', 'followup_10_manager', 'dry run']]);
  assert.match(b.msgs()[4][3], /^Test N1 \(N1\) has not submitted the checklist due at 06:00\.$/);
  assert.match(b.msgs()[0][3], /https:\/\/form\?e=N1/); // the designation's prefilled form link
  assert.equal(b.fetched(), 0, 'dry run: WhatsApp never called');
});

test('reminders: a submission stops reminders; messages from the previous shift do not count', () => {
  const b = load([['N1', 'Night', '06:00']], {
    subs: [['N1', '2026-12-12', 'Night', 5, '5', '05:50', 'form', 'On time']],
    messages: [['2026-12-13 05:31', 'N1', 'reminder_30', 'x', 'dry run']], // previous night's shift
  });
  b.ctx.sendReminders(ist('2026-12-14 05:31'));
  assert.deepEqual(b.msgs().map(m => [m[0], m[2]]).slice(1), [['2026-12-14 05:31', 'reminder_30']]);
  b.sheets.Submissions.rows.push(['N1', '2026-12-13', 'Night', 5, '5', '05:40', 'form', 'On time']);
  b.ctx.sendReminders(ist('2026-12-14 05:56'));
  b.ctx.sendReminders(ist('2026-12-14 06:01'));
  assert.equal(b.msgs().length, 2);
  assert.equal(b.subs().length, 2);
});

test('reminders: read from the Reminders tab; inactive and unreadable rows skipped; a late submission stops follow-ups', () => {
  const b = load([['N1', 'Night', '06:00']], { reminders: [
    [20, 'Before deadline', 'Employee', 'Y'], [5, 'Before deadline', 'Employee', 'N'], ['soon', 'Before deadline', 'Employee', 'Y'],
    [3, 'After deadline', 'Manager', 'Y'], [30, 'After deadline', 'Employee', 'Y']] });
  for (const t of ['05:39', '05:40', '05:56', '06:02', '06:03', '06:20']) b.ctx.sendReminders(ist('2026-12-14 ' + t));
  assert.deepEqual(b.msgs().map(m => [m[0].slice(11), m[2]]), [['05:40', 'reminder_20'], ['06:03', 'followup_3_manager']]);
  b.sheets['Form: Tester'].rows.push([ist('2026-12-14 06:25'), 'N1', ticks(1), 'Late bus']);
  b.ctx.scoreResponses();
  b.ctx.sendReminders(ist('2026-12-14 06:31'));
  assert.equal(b.msgs().length, 2, 'Late submission: no +30 follow-up');
  assert.equal(b.subs()[0][7], 'Late');
});

test('reminders: an empty Reminders tab sends nothing but still marks Not submitted', () => {
  const b = load([['N1', 'Night', '06:00']], { reminders: [] });
  for (const t of ['05:31', '05:56', '06:01', '06:11']) b.ctx.sendReminders(ist('2026-12-14 ' + t));
  assert.deepEqual([b.msgs().length, b.subs().length], [0, 1]);
});

const LIVE = { settings: [['form_open', 'yes'], ['whatsapp_mode', 'Live ']], props: { BOT_URL: 'https://dash/api/bot/send', BOT_SECRET: 's'.repeat(40) } };

test('send path: live goes through the dashboard with the bot secret; dry run touches no network', () => {
  const b = load([['N1', 'Night', '06:00']], LIVE);
  b.ctx.sendReminders(ist('2026-12-14 05:31'));
  assert.equal(b.msgs()[0][4], 'accepted');
  assert.deepEqual(plain(b.calls), [{ url: 'https://dash/api/bot/send', auth: 'Bearer ' + 's'.repeat(40),
    payload: { to: '910000000001', kind: 'reminder', template: 'checklist_reminder', params: ['Test N1', '06:00', 'https://form?e=N1'] } }]);
  const d = load([['N1', 'Night', '06:00']], { ...LIVE, settings: [['whatsapp_mode', 'dry_run']] });
  d.ctx.sendReminders(ist('2026-12-14 05:31'));
  assert.deepEqual([d.msgs()[0][4], d.fetched()], ['dry run', 0]);
});

test('admin panel rules: MD recipient, per-rule and per-type templates, pause, and the Meta message ID is kept', () => {
  const settings = [['whatsapp_mode', 'live'], ['md_phone', '919876500000'], ['template_alert', 'kcl_alert_v2'], ['template_followup', 'kcl_follow_v2']];
  const reminders = [['20', 'Before deadline', 'Employee', 'Y', 'RM001', 'kcl_early'], ['10', 'After deadline', 'Employee + Manager + MD', 'Y', 'RM002', '']];
  const b = load([['N1', 'Night', '06:00']], { ...LIVE, settings, reminders, server: p => ({ code: 200, body: { status: 'accepted', wamid: 'wamid.' + p.kind } }) });
  b.ctx.sendReminders(ist('2026-12-14 05:45'));
  b.ctx.sendReminders(ist('2026-12-14 06:11'));
  assert.deepEqual(plain(b.calls).map(c => [c.payload.to, c.payload.kind, c.payload.template]), [
    ['910000000001', 'reminder', 'kcl_early'],            // rule's own template
    ['910000000001', 'followup', 'kcl_follow_v2'],        // blank rule template -> Settings template_followup
    ['919000000001', 'alert', 'kcl_alert_v2'],            // manager M01
    ['919876500000', 'alert', 'kcl_alert_v2']]);          // MD from Settings md_phone
  const m = b.msgs();
  assert.deepEqual(m.map(r => r[2]), ['reminder_20', 'followup_10', 'followup_10_manager', 'followup_10_md']);
  assert.deepEqual(m[3].slice(4), ['accepted', '919876500000', 'kcl_alert_v2', JSON.stringify(['Test N1', 'N1', '06:00']), 'wamid.alert', 'RM002']);
  b.ctx.sendReminders(ist('2026-12-14 06:20'));
  assert.equal(b.msgs().length, 4, 'each stage once, MD copy included');

  const p = load([['N1', 'Night', '06:00']], { ...LIVE, settings: [...settings, ['whatsapp_paused', 'yes']], reminders });
  p.ctx.sendReminders(ist('2026-12-14 05:45'));
  assert.deepEqual([p.msgs()[0][4], p.fetched()], ['paused', 0], 'paused: logged, nothing sent');
});

test('quickBuild re-plans at once when the Reminders tab changes, and only then', () => {
  const b = load([['N1', 'Night', '06:00']], { reminders: [['30', 'Before deadline', 'Employee', 'Y', 'RM001', '']] });
  let plans = 0;
  b.ctx.plan = () => { plans++; };
  b.ctx.buildIfChanged = () => 'no change';
  b.ctx.quickBuild(); b.ctx.quickBuild();
  assert.equal(plans, 1, 'first run, then nothing changed');
  b.sheets.Reminders.rows[1][0] = '45';
  b.ctx.quickBuild();
  assert.equal(plans, 2, 'rule edited in the panel: booked again within 5 minutes');
});

// ---------- item 2: rule changes, triggers, no repeats ----------
const RULES = (...r) => r.map(([id, minutes, when, to = 'Employee', active = 'Y']) => [minutes, when, to, active, id, '']);

test('a rule change re-books the reminder runs: old ones removed, never over 20 triggers, other triggers kept', () => {
  // 30 people on 30 different deadlines in the next hour, 4 rules each: far more due times than triggers allowed.
  const people = Array.from({ length: 30 }, (_, i) => [`P${i}`, `S${i}`, `10:${String(5 + i).padStart(2, '0')}`, { start: '02:00' }]);
  const triggers = [];
  const b = load(people, { now: ist('2026-12-14 09:30'), triggers, reminders: RULES(['RM001', '30', 'Before deadline'], ['RM002', '15', 'Before deadline'],
    ['RM003', '5', 'Before deadline'], ['RM004', '10', 'After deadline']) });
  b.ctx.buildIfChanged = () => 'no change';
  b.ctx.setup(); // onSubmit + hourly plan + 5-minute quickBuild, then plan() books the runs
  const count = h => triggers.filter(t => t.h === h).length;
  assert.deepEqual([count('onSubmit'), count('plan'), count('quickBuild')], [1, 1, 1]);
  assert.equal(count('runDue'), 15, 'capped at 15 one-off runs');
  assert.ok(triggers.length <= 20, `${triggers.length} triggers`);
  const before = triggers.filter(t => t.h === 'runDue');

  b.sheets.Reminders.rows[1][0] = '45'; // the owner edits RM001 in the Admin Panel
  b.ctx.quickBuild();
  assert.ok(before.every(t => !triggers.includes(t)), 'every old reminder run removed');
  assert.equal(count('runDue'), 15);
  assert.deepEqual([count('onSubmit'), count('plan'), count('quickBuild')], [1, 1, 1], 'setup triggers untouched');
  assert.ok(triggers.length <= 20);
  b.ctx.quickBuild(); b.ctx.quickBuild();
  assert.ok(triggers.length <= 20, 'repeated runs never pile up');
});

test('more than 15 send times in one hour: the extra ones are sent late (within 5 minutes), never dropped', () => {
  // 30 people, deadlines 10:05..10:34, one rule 30 min before: due 09:35..10:04, all in the next hour.
  const people = Array.from({ length: 30 }, (_, i) => [`P${String(i).padStart(2, '0')}`, `S${i}`, `10:${String(5 + i).padStart(2, '0')}`, { start: '02:00' }]);
  const b = load(people, { now: ist('2026-12-14 09:30'), reminders: RULES(['RM001', '30', 'Before deadline']) });
  b.ctx.buildIfChanged = () => 'no change';
  b.ctx.plan();
  assert.equal(b.triggers.filter(t => t.h === 'runDue').length, 15, 'P00-P14 get a booked run');
  assert.ok(JSON.parse(b.store.OVERFLOW_AT).length >= 15, 'every time past the 15th saved (reminders, Not submitted marking, summaries), not dropped');
  const sentTo = () => b.msgs().map(m => m[1]).sort();
  b.store.REMINDERS_HASH = b.ctx.hash_(b.ctx.rows_('Reminders')); // as after setup(): rules already seen
  b.tick(ist('2026-12-14 09:49'));                                  // booked runs fired for P00-P14
  assert.equal(sentTo().length, 15);
  b.tick(ist('2026-12-14 09:55'));                                  // 5-minute check: overflow P15-P20 are due
  assert.deepEqual(sentTo().slice(15), ['P15', 'P16', 'P17', 'P18', 'P19', 'P20'], 'late by at most 5 minutes');
  b.tick(ist('2026-12-14 10:00'));
  b.tick(ist('2026-12-14 10:05'));
  assert.deepEqual(sentTo(), people.map(p => p[0]), 'all 30, each once');
  b.tick(ist('2026-12-14 10:10'));
  assert.equal(b.msgs().filter(m => m[2] === 'reminder_30').length, 30, 'no reminder repeated later (the manager summary that follows is expected)');
});

test('the same reminder is never sent twice: editing its minutes, a late run, or a second run in the same minute', () => {
  const rules = RULES(['RM001', '30', 'Before deadline', 'Employee + Manager']);
  const b = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }]], { reminders: rules });
  b.ctx.sendReminders(ist('2026-12-14 17:05'));
  b.ctx.sendReminders(ist('2026-12-14 17:05'));
  assert.deepEqual(b.msgs().map(m => [m[2], m.at(-1)]), [['reminder_30', 'RM001'], ['reminder_30_manager', 'RM001']]);
  b.sheets.Reminders.rows[1][0] = '45';           // RM001 edited: 30 -> 45 minutes
  b.ctx.sendReminders(ist('2026-12-14 17:10'));
  assert.equal(b.msgs().length, 2, 'RM001 already went out this shift');
  b.sheets.Reminders.rows.push(...RULES(['RM002', '10', 'Before deadline'])); // a different reminder still goes
  b.ctx.sendReminders(ist('2026-12-14 17:21'));
  assert.deepEqual(b.msgs().map(m => m.at(-1)), ['RM001', 'RM001', 'RM002']);
  b.ctx.sendReminders(ist('2026-12-14 17:25'));
  assert.equal(b.msgs().length, 3);

  // A row from before rule IDs (no rule_id) still blocks a repeat by its type.
  const old = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }]], { reminders: rules,
    messages: [['2026-12-14 17:00', 'G1', 'reminder_30', 'old', 'dry run']] });
  old.ctx.sendReminders(ist('2026-12-14 17:05'));
  assert.equal(old.msgs().length, 1);
});

test('a record corrected in the Admin Panel is never rescored, and stops reminders for that shift', () => {
  const row = ['G1', '2026-12-14', 'General', 4, 5, '', 'corrected', 'Late'];
  const b = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }]],
    { subs: [row], responses: [[ist('2026-12-14 18:30'), 'G1', ticks(1), '']], reminders: RULES(['RM004', '10', 'After deadline']) });
  b.ctx.scoreResponses();
  b.ctx.sendReminders(ist('2026-12-14 17:45'));
  assert.deepEqual(b.subs(), [row]);
  assert.equal(b.msgs().length, 0);
});

test('email fallback: dashboard down -> failed row, one email per 6 hours, retried on the next run', () => {
  let up = false;
  const b = load([['N1', 'Night', '06:00']], { ...LIVE, server: () => { if (!up) throw new Error('DNS'); return { code: 200, body: { status: 'accepted' } }; } });
  b.ctx.sendReminders(ist('2026-12-14 05:31'));
  b.ctx.sendReminders(ist('2026-12-14 05:35'));
  assert.deepEqual(b.msgs().map(m => m[4]), ['failed: dashboard unreachable', 'failed: dashboard unreachable'], 'retried');
  assert.equal(b.mails.length, 1, 'one email, not one per message');
  assert.equal(b.mails[0].to, 'owner@kcl.test');
  assert.ok(!/Test N1|9100/.test(b.mails[0].body), 'no names or numbers in the email');
  up = true;
  b.ctx.sendReminders(ist('2026-12-14 05:40'));
  assert.equal(b.msgs().at(-1)[4], 'accepted');
  const w = load([['N1', 'Night', '06:00']], { ...LIVE, server: () => ({ code: 401, body: { status: 'unauthorized' } }) });
  w.ctx.sendReminders(ist('2026-12-14 05:31'));
  assert.deepEqual([w.msgs()[0][4], w.mails.length], ['failed: dashboard answered 401', 1], 'wrong secret also emails');
  const n = load([['N1', 'Night', '06:00']], { ...LIVE, props: {} });
  n.ctx.sendReminders(ist('2026-12-14 05:31'));
  assert.deepEqual([n.msgs()[0][4], n.mails.length], ['failed: BOT_URL or BOT_SECRET not set', 1]);
});

test('manager summary: after the last follow-up +5, once per manager and shift, own people only, submitted and missed', () => {
  const b = load([['N1', 'Night', '06:00'], ['N2', 'Night', '06:00'], ['N3', 'Night', '06:00', { manager: 'M02' }]], {
    managers: [['M02', '', '919000000002', 'Y', 'A, B', 'Y'], ['M03', '', '919000000003', 'N', 'All', 'Y']],
    subs: [['N1', '2026-12-13', 'Night', 5, '5', '06:05', 'form', 'Late']],
  });
  b.ctx.sendReminders(ist('2026-12-14 06:01')); // marks N2 and N3 Not submitted
  b.ctx.sendSummaries(ist('2026-12-14 06:14'));
  assert.ok(!b.msgs().some(m => m[2].startsWith('summary')), 'not before 06:15 (+10 follow-up, +5)');
  b.ctx.sendSummaries(ist('2026-12-14 06:15'));
  b.ctx.sendSummaries(ist('2026-12-14 07:00'));
  const sums = b.msgs().filter(m => m[2].startsWith('summary'));
  assert.deepEqual(sums.map(m => [m[1], m[2], m[4]]), [['M:M01', 'summary_Night_2026-12-13', 'dry run']], 'M02 covers A, B only; M03 opted out');
  assert.equal(sums[0][3], 'Checklist summary, Night shift 2026-12-13. Submitted 1: Test N1 (N1, late). Not submitted 1: Test N2 (N2).');
});

test('manager summary: long name lists are cut at 380 characters, whole names only, ending "and N more"', () => {
  const ids = n => Array.from({ length: n }, (_, i) => 'N' + String(i + 1).padStart(2, '0'));
  const late = ids(40), missed = ids(80).slice(40);
  const b = load([...late, ...missed].map(id => [id, 'Night', '06:00']), {
    subs: late.map(id => [id, '2026-12-13', 'Night', 5, '5', '06:05', 'form', 'Late']),
  });
  b.ctx.sendReminders(ist('2026-12-14 06:01'));
  b.ctx.sendSummaries(ist('2026-12-14 06:15'));
  const sum = b.msgs().find(m => m[1] === 'M:M01' && m[2].startsWith('summary'));
  const p = JSON.parse(sum[7]);
  assert.deepEqual([p[2], p[4]], ['40', '40'], 'counts are the full counts');
  for (const [list, want] of [[p[3], late.map(id => `Test ${id} (${id}, late)`)], [p[5], missed.map(id => `Test ${id} (${id})`)]]) {
    assert.ok(list.length <= 380, list.length + ' chars');
    const [, shown, more] = list.match(/^(.*) and (\d+) more$/);
    const names = shown.split(/(?<=\)), /); // between names, not inside "(N01, late)"
    assert.deepEqual(names, want.slice(0, names.length), 'whole names, in order, none cut mid-way');
    assert.equal(names.length + Number(more), 40, 'shown + "N more" = everyone');
    assert.ok((shown + ', ' + want[names.length] + ' and ' + (Number(more) - 1) + ' more').length > 380, 'as many names as fit');
  }
  assert.equal(b.ctx.nameList_(['Test S1 (S1)']), 'Test S1 (S1)', 'a short list is left whole');
  assert.equal(b.ctx.nameList_([]), 'none');
  assert.equal(b.ctx.nameList_(['x'.repeat(400)]), 'and 1 more');
});

test('days off: no reminder and no "Not submitted" on a non-working day, the weekly off or a holiday', () => {
  const b = load([
    ['S1', 'General', '17:30', { start: '09:00', shift_type: 'General', working_days: 'Mon-Sat' }], // Sunday off
    ['W1', 'B', '22:00', { start: '14:00', weekly_off: 'Mon' }],
  ], { holidays: [['2026-12-15', 'Test holiday']] });
  for (const t of ['2026-12-13 17:10', '2026-12-13 18:00']) b.ctx.sendReminders(ist(t)); // Sunday
  assert.ok(!b.msgs().some(m => m[1] === 'S1'), 'S1 does not work Sundays');
  assert.ok(!b.subs().some(r => r[0] === 'S1'));
  const before = b.msgs().length;
  for (const t of ['2026-12-14 21:40', '2026-12-14 23:00']) b.ctx.sendReminders(ist(t)); // Monday: W1's weekly off
  assert.ok(!b.msgs().slice(before).some(m => m[1] === 'W1'));
  assert.ok(!b.subs().some(r => r[0] === 'W1' && r[1] === '2026-12-14'));
  const n = b.msgs().length, s = b.subs().length;
  for (const t of ['2026-12-15 17:10', '2026-12-15 18:00', '2026-12-15 21:40', '2026-12-15 23:00']) b.ctx.sendReminders(ist(t)); // holiday
  assert.deepEqual([b.msgs().length, b.subs().length], [n, s]);
  // A working day is still checked: S1 missed Monday, so the 21:40 Monday run marked it and sent the follow-up.
  assert.ok(b.subs().some(r => r[0] === 'S1' && r[1] === '2026-12-14' && r[7] === 'Not submitted'));
  assert.ok(b.msgs().some(m => m[1] === 'S1' && m[2] === 'followup_10'));
});

test('untracked people get nothing: inactive, no checklist for the designation, or no shift', () => {
  const b = load([
    ['I1', 'Night', '06:00', { active: 'N' }],
    ['D1', 'Night', '06:00', { designation: 'No checklist here' }],
  ]);
  b.sheets.People.rows.push(['R1', 'Test R1', '', 'Tester', 'Test', 'Rotating', '', '', 'Y', 'M01', 'Y', '', '']); // rotating, no shift yet
  for (const t of ['2026-12-14 05:31', '2026-12-14 06:01']) b.ctx.sendReminders(ist(t));
  assert.deepEqual([b.msgs().length, b.subs().length], [0, 0]);
  const plain = JSON.parse(JSON.stringify(b.ctx.readEmployees().map(e => [e.employee_id, e.tracked]))); // vm arrays: other realm
  assert.deepEqual(plain, [['I1', false], ['D1', false], ['R1', false]]);
});

const planAt = (b, when) => {
  const booked = [];
  b.ctx.ScriptApp = { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ after: ms => ({ create: () => booked.push(ms / 60000) }) }) }) };
  b.ctx.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
  // A rebuild already in progress, so plan()'s buildIfChanged() returns at once.
  b.ctx.PropertiesService = { getScriptProperties: () => ({ getProperty: k => (k === 'BUILD_STEP' ? 'running' : null), setProperty() {}, deleteProperty() {} }) };
  const RealDate = Date;
  b.ctx.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ist(when)])); } };
  vm.runInContext('plan()', b.ctx);
  return booked;
};

test('plan: reminder runs for a 06:00 end are booked across the hour', () => {
  assert.deepEqual(planAt(load([['N1', 'Night', '06:00']]), '2026-12-14 05:00'), [31, 46, 56, 61]); // 05:31, 05:46, 05:56, 06:01; the 06:11 follow-up is booked by the 06:00 plan
});

test('plan: bookings made at 23:59 wrap past midnight', () => {
  // shift 16:30-00:30: reminders at 00:01, 00:16, 00:26; Not submitted 00:31; follow-up (+10) 00:41; summary (+15) 00:46
  assert.deepEqual(planAt(load([['N1', 'Night', '00:30']]), '2026-12-13 23:59'), [2, 17, 27, 32, 42, 47]); // + summary 00:46
});

// A form tab like a real one: rows, and the form it belongs to.
const formTab = (rows, id) => ({ rows, getFormUrl: () => 'https://docs.google.com/forms/d/' + id + '/edit', getLastRow() { return this.rows.length; },
  getDataRange() { return { getValues: () => this.rows, getDisplayValues: () => this.rows.map(r => r.map(String)) }; } });

test('shifts and frequency: each shift has its own form and tasks; Weekly counts when ticked, or as missed on the last working day', () => {
  const b = load([['A1', 'A', '14:00', { start: '06:00' }], ['B1', 'B', '22:00', { start: '14:00' }]]);
  b.sheets.Tasks.rows.push(['T0006', 'CL001', 6, 'Lock the B bay', 'Daily', 'B', 'Y', 'Y'], ['T0007', 'CL001', 7, 'Weekly stock count', 'Weekly', 'All', 'Y', 'Y']);
  const F = b.sheets.Forms.rows;
  F[0].push('shift'); F[1].push('A'); F.push(['R001', 'Tester', 'F2', 'https://fill2', '', 'https://formB?e={employee_id}', 'h', '', 'B']);
  const [a1, b1] = b.ctx.readEmployees();
  assert.deepEqual([...a1.tasks.map(t => t.task_id + '#' + t.no)], ['T0001#1', 'T0002#2', 'T0003#3', 'T0004#4', 'T0005#5', 'T0007#6'], 'shift A: no B-only task');
  assert.deepEqual([...b1.tasks.map(t => t.task_id + '#' + t.no)], ['T0001#1', 'T0002#2', 'T0003#3', 'T0004#4', 'T0005#5', 'T0006#6', 'T0007#7']);
  assert.deepEqual([a1.tasks_total, b1.tasks_total], [5, 6], 'Weekly is not an every-day task');
  assert.deepEqual([a1.form_link, b1.form_link], ['https://form?e=A1', 'https://formB?e=B1'], 'each person gets their shift\'s form');

  b.sheets['Form: Tester'].rows.push(
    [ist('2026-12-16 10:00'), 'A1', ticks(1, 2, 3, 4, 5) + ', 6. Weekly stock count *', ''],  // Wed: weekly done on A's form (no. 6)
    [ist('2026-12-20 10:00'), 'A1', ticks(1, 2, 3, 4, 5), '']);                                 // Sun: last working day, done earlier
  b.sheets['Form: Tester B'] = formTab([['Timestamp', 'Employee ID', 'Tester checks', 'Reason'],
    [ist('2026-12-16 18:00'), 'B1', ticks(1, 2) + ', 6. Lock the B bay *', ''],                  // Wed: weekly not due yet
    [ist('2026-12-20 18:00'), 'B1', ticks(1, 2, 3, 4, 5, 6), '']], 'F2');                         // Sun: weekly never done -> missed
  b.ctx.scoreResponses();
  const got = Object.fromEntries(b.resp().map(r => [r[1] + ' ' + r[3], [r[4], r[5], r[6], r[9]]]));
  assert.deepEqual(got, {
    'A1 2026-12-16': [6, 6, '', 'T0001, T0002, T0003, T0004, T0005, T0007'],
    'A1 2026-12-20': [5, 5, '', 'T0001, T0002, T0003, T0004, T0005'],
    'B1 2026-12-16': [3, 6, 'T0003, T0004, T0005', 'T0001, T0002, T0006'],
    'B1 2026-12-20': [6, 7, 'T0007', 'T0001, T0002, T0003, T0004, T0005, T0006'],
  });
});

test('Weekly: done last week does not cover this week. Monthly: done once covers the month; never done is missed on the last working day', () => {
  const G = { start: '09:00', shift_type: 'General', working_days: 'Mon-Fri' };
  const b = load([['G1', 'General', '17:30', G], ['G2', 'General', '17:30', G]]);
  b.sheets.Tasks.rows.push(['T0007', 'CL001', 6, 'Weekly count', 'Weekly', 'All', 'Y', 'Y'], ['T0008', 'CL001', 7, 'Month close', 'Monthly', 'All', 'Y', 'Y']);
  b.sheets['Form: Tester'].rows.push(
    [ist('2026-12-11 10:00'), 'G1', '6. Weekly count *, 7. Month close *', ''], // Fri 11th: both done, previous week
    [ist('2026-12-18 10:00'), 'G1', ticks(1), ''],                               // Fri 18th: last working day of this week
    [ist('2026-12-31 10:00'), 'G1', ticks(1), ''],                               // Thu 31st: last working day of December
    [ist('2026-12-31 10:00'), 'G2', ticks(1), '']);                              // G2 never closed the month
  b.ctx.scoreResponses();
  const got = Object.fromEntries(b.resp().map(r => [r[1] + ' ' + r[3], r[6]]));
  assert.equal(got['G1 2026-12-18'], 'T0002, T0003, T0004, T0005, T0007', "last week's count does not cover this week");
  assert.equal(got['G1 2026-12-31'], 'T0002, T0003, T0004, T0005', 'month close done on the 11th; the week still has Fri 1 Jan to go');
  assert.equal(got['G2 2026-12-31'], 'T0002, T0003, T0004, T0005, T0008', 'never closed: missed on the last working day of the month');
});

// End to end, bot -> dashboard -> Meta, with a fake Supabase and a fake Meta behind fetch. Proves the token and IDs saved
// in the panel, and the template the owner picked, are what reach Meta when the script sends.
test('send path end to end: panel-saved token/IDs and the picked template reach (fake) Meta', async () => {
  Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'k', WA_ENC_KEY: Buffer.alloc(32, 7).toString('base64') });
  delete process.env.DEMO_MODE;
  let db = null; const meta = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), body = init.body ? JSON.parse(init.body) : null;
    if (u.startsWith('https://sb.test/rest/v1/wa_config')) {
      if (init.method === 'POST') db = { ...body };
      else if (init.method === 'PATCH') db = { ...db, ...body };
      return Response.json(init.method ? null : db ? [db] : []);
    }
    if (u.startsWith('https://graph.facebook.com/')) {
      meta.push({ url: u, auth: init.headers.Authorization, body });
      return Response.json({ messages: [{ id: 'wamid.fake' + meta.length }] });
    }
    throw new Error('unexpected fetch ' + u);
  };
  const wa = await import('../lib/whatsapp.ts');
  const { botSend } = await import('../lib/waActions.ts');
  const { realMeta } = await import('../lib/meta.ts');
  const save = async token => wa.saveConfig(wa.checkInput({ phone_id: '1234567890123', waba_id: '9876543210987', api_version: 'v21.0',
    language: 'en', token }, await wa.loadConfig()), await wa.loadConfig());

  await save('EAAG' + 'a'.repeat(30) + 'OLD1');
  assert.equal(db.token_hint, '…OLD1');
  assert.ok(!JSON.stringify(db).includes('a'.repeat(30)), 'token stored sealed, never in plain text');

  // The script, with the owner's pick for reminders, sends one message; its payload goes to the dashboard's botSend.
  const b = load([['N1', 'Night', '06:00']], { ...LIVE, settings: [['whatsapp_mode', 'live'], ['template_reminder', 'kcl_reminder_v2']] });
  b.sheets.People.rows[1][2] = '919812345678';
  b.ctx.sendReminders(ist('2026-12-14 05:31'));
  const sent = plain(b.calls).map(c => c.payload);
  assert.equal(sent[0].template, 'kcl_reminder_v2');
  const rows = t => { const [h, ...r] = t?.rows ?? [[]]; return r.map(v => Object.fromEntries(h.map((k, i) => [k, v[i]]))); };
  const snap = () => ({ Settings: rows(b.sheets.Settings), Reminders: rows(b.sheets.Reminders), People: rows(b.sheets.People), Managers: rows(b.sheets.Managers) });
  const r = await botSend(sent[0], snap(), await wa.loadConfig(), realMeta);
  assert.deepEqual(r, { code: 200, status: 'accepted', wamid: 'wamid.fake1' });
  assert.equal(meta[0].url, 'https://graph.facebook.com/v21.0/1234567890123/messages');
  assert.equal(meta[0].auth, 'Bearer EAAG' + 'a'.repeat(30) + 'OLD1');
  assert.equal(meta[0].body.template.name, 'kcl_reminder_v2');
  assert.equal(meta[0].body.to, '919812345678');

  // The old default template is refused; a re-saved token is used on the next send.
  assert.equal((await botSend({ ...sent[0], template: 'checklist_reminder' }, snap(), await wa.loadConfig(), realMeta)).code, 400);
  await save('EAAG' + 'b'.repeat(30) + 'NEW2');
  await botSend(sent[0], snap(), await wa.loadConfig(), realMeta);
  assert.equal(meta.length, 2, 'refused message never reached Meta');
  assert.equal(meta[1].auth, 'Bearer EAAG' + 'b'.repeat(30) + 'NEW2');
});

test('scoring fills the person tab: that day\'s column of this month\'s block, ✓ ticked, ✗ missed; other blocks untouched', () => {
  const b = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }]],
    { responses: [[ist('2026-12-14 09:10'), 'G1', ticks(1, 3), '']] });
  const grid = [['Month 2026-12', '', '', 'G1 Test G1'], ['No', 'Task', 'Freq', 1],
    ...[1, 2, 3, 4, 5].map(n => [n, `Task ${n}, with a comma`, 'Daily']), [''],
    ['Month 2026-11', '', ''], ['No', 'Task', 'Freq'], [1, 'Task 1, with a comma', 'Daily']];
  const rows = grid.map(r => [...r, ...Array(34 - r.length).fill('')]);
  b.sheets['G1 Test G1'] = { rows, getLastRow: () => rows.length, getFormUrl: () => '',
    getRange: (r, c, nr, nc) => ({ getDisplayValues: () => rows.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc).map(String)),
      setValues: v => v.forEach((x, i) => x.forEach((y, j) => { rows[r - 1 + i][c - 1 + j] = y; })) }) };
  b.ctx.scoreResponses();
  assert.deepEqual(rows.slice(2, 7).map(r => r[3 + 13]), ['✓', '✗', '✓', '✗', '✗'], 'day 14 = column Q');
  assert.ok(rows.every((r, i) => (i >= 2 && i < 7) || r[16] === ''), 'nothing else written');
});

// ---------- optional part of the form: extra work, rating, suggestion ----------
const OPTIONAL = ['Did you do extra work?', 'Extra work 1', 'Add another?', 'Extra work 2', 'Add another?', 'Extra work 3', 'Add another?', 'Rate us', 'Suggestions'];
const FEEDBACK_HEAD = ['Timestamp', 'Employee ID', 'Other work', 'Rating', 'Suggestion'];
/** A person tab with this month's block (5 tasks + the Extra work row); cells and notes readable like Sheets. */
function personTabFake(month) {
  const rows = [['Month ' + month, '', '', 'G1'], ['No', 'Task', 'Freq'], ...[1, 2, 3, 4, 5].map(n => [n, `Task ${n}, with a comma`, 'Daily']),
    ['', 'Extra work', 'count'], ['']].map(r => [...r, ...Array(34 - r.length).fill('')]);
  const notes = rows.map(() => Array(34).fill(''));
  const range = (r, c, nr = 1, nc = 1) => ({
    getDisplayValues: () => rows.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc).map(String)),
    setValues: v => v.forEach((x, i) => x.forEach((y, j) => { rows[r - 1 + i][c - 1 + j] = y; })),
    getValue: () => rows[r - 1][c - 1], setValue: v => { rows[r - 1][c - 1] = v; },
    getNote: () => notes[r - 1][c - 1], setNote: n => { notes[r - 1][c - 1] = n; } });
  return { rows, notes, getLastRow: () => rows.length, getFormUrl: () => '', getRange: range };
}
function withOptional(answers, opts = {}) {
  const b = load([['G1', 'General', '17:30', { start: '09:00', shift_type: 'General' }]], opts);
  const form = b.sheets['Form: Tester'];
  form.rows[0].push(...OPTIONAL);
  answers.forEach(([at, ticked, opt]) => form.rows.push([ist(at), 'G1', ticked, '', ...OPTIONAL.map(h => opt[h] ?? '')]));
  b.sheets['G1 Test G1'] = personTabFake('2026-12');
  return b;
}

test('optional part, nothing filled: no Employee_Feedback row, no extra work mark, the score as before', () => {
  const b = withOptional([['2026-12-14 09:10', ticks(1, 3), {}]]);
  b.sheets.Employee_Feedback = { rows: [FEEDBACK_HEAD], getFormUrl: () => '', getDataRange() { return { getValues: () => this.rows }; }, appendRow(a) { this.rows.push(a); } };
  b.ctx.scoreResponses();
  assert.deepEqual(b.subs(), [['G1', '2026-12-14', 'General', 2, 5, '09:10', 'form', 'On time']]);
  assert.equal(b.sheets.Employee_Feedback.rows.length, 1);
  assert.equal(b.sheets['G1 Test G1'].rows[7][3 + 13], '', 'Extra work row untouched');
});

test('optional part, 3 extra works: one feedback row (new lines), tab count 3 + note, never in the score; a rerun adds nothing', () => {
  const b = withOptional([['2026-12-14 09:10', ticks(1, 3), { 'Did you do extra work?': 'Yes', 'Extra work 1': '4. Unloaded a truck',
    'Add another?': 'Yes', 'Extra work 2': 'Fixed the label printer', 'Extra work 3': 'Trained a new joiner', 'Rate us': 4, 'Suggestions': 'More fans' }]]);
  b.sheets.Employee_Feedback = { rows: [FEEDBACK_HEAD], getFormUrl: () => '', getDataRange() { return { getValues: () => this.rows }; }, appendRow(a) { this.rows.push(a); } };
  b.ctx.scoreResponses();
  // "4. Unloaded a truck" is extra work, not task 1: still 2 of 5, the same tasks missed
  assert.deepEqual(b.subs(), [['G1', '2026-12-14', 'General', 2, 5, '09:10', 'form', 'On time']]);
  assert.deepEqual(b.resp()[0].slice(6, 7), ['T0002, T0004, T0005']);
  const fb = b.sheets.Employee_Feedback.rows;
  assert.equal(fb.length, 2);
  assert.deepEqual([fb[1][1], fb[1][2], fb[1][3], fb[1][4]], ['G1', '4. Unloaded a truck\nFixed the label printer\nTrained a new joiner', '4', 'More fans']);
  assert.ok(fb[1][0] instanceof Date, 'timestamp kept as a date, like form rows');
  const t = b.sheets['G1 Test G1'];
  assert.equal(t.rows[7][3 + 13], 3, 'day 14 = column Q, on the Extra work row');
  assert.equal(t.notes[7][3 + 13], '4. Unloaded a truck\nFixed the label printer\nTrained a new joiner');
  assert.deepEqual(t.rows.slice(2, 7).map(r => r[16]), ['✓', '✗', '✓', '✗', '✗'], 'task marks stop above the Extra work row');
  b.ctx.scoreResponses();
  assert.equal(fb.length, 2, 'rerun: no second feedback row');
  assert.equal(t.rows[7][16], 3, 'rerun: count not doubled');
});

test('optional part: the live sheet writes to the KCL Feedback sheet, a copy only to its own tab; a failure never stops scoring', () => {
  const ans = [['2026-12-14 09:10', ticks(1), { 'Rate us': 5 }]];
  const live = { rows: [FEEDBACK_HEAD], getFormUrl: () => '', getDataRange() { return { getValues: () => this.rows }; }, appendRow(a) { this.rows.push(a); } };
  const L = withOptional(ans, { sheetId: '1RssSV2BLruXRn22SWFZKxruui3bLJZYrqh1zlnhFjjQ',
    openById: id => (id === '1cbmAM0BloYGQ6UNk3PERJru5hAzWQqcP3a2gQ_QPqcw' ? { getSheetByName: n => (n === 'Employee_Feedback' ? live : null) } : null) });
  L.ctx.scoreResponses();
  assert.deepEqual([live.rows.length, live.rows[1][3], L.sheets.Employee_Feedback], [2, '5', undefined]);

  const C = withOptional(ans); // a copy: openById throws if called
  C.sheets.Employee_Feedback = { rows: [FEEDBACK_HEAD], getFormUrl: () => '', getDataRange() { return { getValues: () => this.rows }; }, appendRow(a) { this.rows.push(a); } };
  C.ctx.scoreResponses();
  assert.equal(C.sheets.Employee_Feedback.rows.length, 2);

  const broken = withOptional(ans, { sheetId: '1RssSV2BLruXRn22SWFZKxruui3bLJZYrqh1zlnhFjjQ', openById: () => { throw new Error('no access'); } });
  const err = console.error; console.error = () => {};
  try { broken.ctx.scoreResponses(); } finally { console.error = err; }
  assert.equal(broken.subs().length, 1, 'scored even though feedback could not be saved');
});
