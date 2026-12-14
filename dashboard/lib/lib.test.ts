// Run: npm test   (Node's built-in runner; no test framework)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, normDate, normTime, nowIST } from './time.ts';
import { toRows } from './sheets.ts';
import { dailyLog, dayCounts, scopeFor, upcoming } from './metrics.ts';
import { makeDemo } from './demo.ts';
import type { Snapshot } from './schema.ts';

test('time: IST, serials, text dates, times', () => {
  assert.equal(nowIST(new Date('2026-12-12T20:00:00Z')), '2026-12-13 01:30:00'); // IST is UTC+5:30
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(normDate(46368), '2026-12-12');                   // Sheets serial date
  assert.equal(normDate(46368.75), '2026-12-12 18:00:00');       // serial date-time
  assert.equal(normDate('12/11/2026 9:05:00'), '2026-11-12 09:05:00'); // dd/MM/yyyy text
  assert.equal(normDate('2026-12-12T08:00:00'), '2026-12-12 08:00:00');
  assert.equal(normDate('garbage'), 'garbage');                  // unknown: left as written
  assert.equal(normTime(0.4375), '10:30');
  assert.equal(normTime('9:30 PM'), '21:30');
  assert.equal(normTime('12:15 am'), '00:15');
});

test('toRows: keys by header, normalises dates, drops blank rows, keeps sheet row numbers', () => {
  const rows = toRows([['employee_id', 'date', 'deadline', ''], ['E1', 46368, 0.5, 'x'], ['', '', ''], ['E2', '2026-12-11', '9:00']]);
  assert.deepEqual(rows, [
    { _row: '2', employee_id: 'E1', date: '2026-12-12', deadline: '12:00' },
    { _row: '4', employee_id: 'E2', date: '2026-12-11', deadline: '09:00' },
  ]);
});

const T = '2026-12-12';
const snap: Snapshot = {
  Employees: [
    { employee_id: 'E1', name: 'A', active: 'yes', deadline: '10:00', manager_id: 'M1', tasks_total: '5', shift: 'AM' },
    { employee_id: 'E2', name: 'B', active: 'yes', deadline: '18:00', manager_id: 'M2', tasks_total: '4', shift: 'PM' },
    { employee_id: 'E3', name: 'C', active: 'no', deadline: '09:00', manager_id: 'M1', tasks_total: '4', shift: 'AM' },
  ],
  Submissions: [
    { employee_id: 'E1', date: T, status: 'on time ', tasks_done: '4', tasks_total: '5', submitted_at: `${T} 09:50:00` },
    { employee_id: 'E2', date: '2026-12-11', status: 'Not submitted', tasks_done: '0', tasks_total: '4' },
    { employee_id: 'E1', date: '2026-12-11', status: 'weird', tasks_done: '', tasks_total: '5' },
  ],
  People: [
    { employee_id: 'E1', name: 'A', phone: '919840012345', reporting_manager: 'M1', active: 'Y' },
    { employee_id: 'E2', name: 'B', phone: '', reporting_manager: 'M2', active: 'Y' },
    { employee_id: 'E3', name: 'C', phone: '', reporting_manager: 'M1', active: 'N' },
  ],
  Roles: [{ role_id: 'R001', name: 'Picker' }], Checklists: [{ checklist_id: 'CL001', name: 'Open' }], Tasks: [{ task_id: 'T0001', checklist_id: 'CL001', task: 'x' }],
  Assignments: [{ checklist_id: 'CL001', role_id: 'R001' }], Shifts: [], Holidays: [], Reminders: [], Forms: [],
  Managers: [{ title: 'M1', phone: '919000000001' }],
  Responses: [{ timestamp: `${T} 09:50:00`, employee_id: ' e1 ', shift_date: T, reason: 'Power cut' }],
  Messages: [{ employee_id: 'E2', type: 'reminder' }, { employee_id: 'E1', type: 'reminder' }],
  Users: [{ email: 'x@y.z', role: 'owner' }], Settings: [{ key: 'form_open', value: 'yes' }], 'Audit log': [{ action: 'a' }],
  OtherWork: [{ employee_id: 'E1', date: T, work: 'Stock count' }, { employee_id: 'E2', date: T, work: 'Billing' }],
  Feedback: [{ employee_id: 'E1', date: T, rating: '4', suggestion: 'More chairs' }],
  Review: [{ Name: 'Boss', Rating: '4' }],
};

test('dayCounts: buckets, pending only today, completion %, unknown status kept apart', () => {
  const today = dayCounts(T, snap.Employees, snap.Submissions, T);
  assert.deepEqual([today.onTime, today.late, today.notSubmitted, today.pending, today.pct], [1, 0, 0, 1, 80]);
  const y = dayCounts('2026-12-11', snap.Employees, snap.Submissions, T);
  assert.deepEqual([y.notSubmitted, y.other, y.pending, y.pct], [1, 1, 0, 0]);
  assert.equal(dayCounts('2026-12-01', snap.Employees, snap.Submissions, T).pct, null); // no data -> no number
});

test('upcoming: active, not yet submitted, minutes left', () => {
  const u = upcoming(snap.Employees, snap.Submissions, `${T} 17:00`);
  // E2's 10-18 shift ends in 60 min; E1 already submitted for today's shift, so its NEXT shift (tomorrow 02-10) shows.
  assert.deepEqual(u.map(x => [x.employee.employee_id, x.date, x.minutesLeft]), [['E2', T, 60], ['E1', '2026-12-13', 1020]]);
});

test('dailyLog: joins name and reason, adds pending for today', () => {
  const log = dailyLog(snap, '2026-12-11', T, T);
  const e1 = log.find(r => r.employee_id === 'E1' && r.date === T)!;
  assert.equal(e1.reason, 'Power cut');
  assert.equal(e1.status, 'On time');
  assert.equal(log.find(r => r.employee_id === 'E2' && r.date === T)?.status, 'Pending');
  assert.equal(log.length, 4);
});

test('scopeFor: manager sees only own employees; owner/md see all', () => {
  const m = scopeFor(snap, { email: 'm', role: 'manager', manager_id: 'm1' });
  assert.deepEqual(m.Employees.map(e => e.employee_id), ['E1', 'E3']);
  assert.deepEqual(m.Messages.map(e => e.employee_id), ['E1']);
  assert.equal(m.Responses.length, 1);
  assert.deepEqual([m.Users.length, m['Audit log'].length, m.Managers.length], [0, 0, 0]); // no manager phone numbers
  assert.deepEqual(m.People.map(p => p.employee_id), ['E1', 'E3']);
  assert.deepEqual(m.OtherWork.map(r => r.work), ['Stock count']); // own team only
  assert.equal(m.Feedback.length, 0); // managers never receive feedback
  assert.equal(m.Review.length, 0);   // ... or management reviews
  assert.equal(scopeFor(snap, { email: 'm', role: 'manager', manager_id: '' }).Employees.length, 0);
  assert.equal(scopeFor(snap, { email: 'o', role: 'md', manager_id: '' }), snap);
});

test('demo data: the spec test set, deterministic, 14 days, nothing after now', () => {
  const now = new Date('2026-12-12T06:00:00Z'); // 11:30 IST
  const a = makeDemo(now), b = makeDemo(now);
  assert.deepEqual(a, b);
  assert.ok(a.Submissions.every(s => s.date >= addDays(T, -13) && s.date <= T));
  assert.deepEqual(a.Employees.map(e => `${e.employee_id}:${e.manager_id}`), ['E001:M01', 'E002:M01', 'E003:M01', 'E004:M02', 'E005:M02', 'E006:M02']);
  assert.deepEqual([...new Set(a.Employees.map(e => `${e.shift} ${e.deadline}`))], ['A 14:00', 'B 22:00', 'C 06:00']);
  assert.ok(a.Employees.every(e => e.tracked === 'yes'));
  assert.ok(!a.Submissions.some(s => new Date(s.date + 'T12:00:00Z').getUTCDay() === 0), 'no shift on Sundays (Mon-Sat)');
  assert.ok(a.Messages.every(m => m.delivery_status === 'accepted' && /^wamid\.DEMO-\d+$/.test(m.wamid) && m.template && JSON.parse(m.params).length === 3),
    'demo messages look sent while live, so the send log has delivery statuses');
  assert.deepEqual(a.Users.map(u => u.email), ['owner@kcl.test', 'md@kcl.test', 'manager@kcl.test']);
  const past = makeDemo(new Date('2026-12-12T18:00:00Z')).Submissions;
  assert.deepEqual([...new Set(past.map(s => s.status))].sort(), ['Late', 'Not submitted', 'On time']);
  assert.ok(a.Submissions.every(s => !s.submitted_at || s.submitted_at <= '2026-12-12 11:30:00'));
  // Optional answers exist, but plenty of submissions leave every optional field empty.
  const withOptional = new Set([...a.OtherWork, ...a.Feedback].map(r => `${r.employee_id}|${r.date}`));
  const submitted = a.Submissions.filter(s => s.submitted_at);
  assert.ok(a.OtherWork.length > 0 && a.Feedback.length > 0);
  assert.ok(submitted.some(s => !withOptional.has(`${s.employee_id}|${s.date}`)));
  assert.ok(a.Feedback.every(f => f.rating === '' || /^[1-5]$/.test(f.rating)));
  const known = new Set(a.Employees.filter(e => e.active === 'yes').map(e => e.employee_id));
  assert.ok([...a.OtherWork, ...a.Feedback].every(r => known.has(r.employee_id)));
});

test('feedbackStats: average, daily trend with gaps, 1-5 distribution, blanks ignored', () => {
  const rows = [
    { date: '2026-12-10', rating: '5', suggestion: '' }, { date: '2026-12-10', rating: '3', suggestion: 'x' },
    { date: '2026-12-12', rating: '4', suggestion: '' }, { date: '2026-12-12', rating: '', suggestion: 'only text' },
    { date: '2026-12-12', rating: '9', suggestion: '' }, { date: '2026-11-01', rating: '1', suggestion: '' },
  ];
  const f = feedbackStats(rows, T, 3);
  assert.equal(f.avg, 4); // (5+3+4)/3; out-of-range, blank and out-of-window ratings ignored
  assert.equal(f.rated, 3);
  assert.deepEqual(f.byDay.map(d => d.avg), [4, null, 4]);
  assert.deepEqual(f.dist, [0, 0, 1, 1, 1]);
  assert.equal(feedbackStats([], T, 3).avg, null);
});

// ---- Stage 2: auth + owner actions ----
import { findUser, makeSession, readSession } from './auth.ts';
import { feedbackStats } from './metrics.ts';
import { applyAction, BadRequest } from './admin.ts';

test('session cookie: round-trips, rejects tampering and expiry', () => {
  process.env.AUTH_SECRET = 'x'.repeat(32);
  const c = makeSession('a@b.c', 1000);
  assert.equal(readSession(c, 2000), 'a@b.c');
  assert.equal(readSession(c, 1000 + 8 * 86400e3), null);                 // expired
  const [p, s] = c.split('.');
  const forged = Buffer.from(JSON.stringify({ email: 'owner@x.y', exp: 9e15 })).toString('base64url');
  assert.equal(readSession(`${forged}.${s}`, 2000), null);                // payload swapped
  assert.equal(readSession(`${p}.AAAA`, 2000), null);
  assert.equal(readSession(undefined), null);
});

test('findUser: case-insensitive allowlist, unknown role denied', () => {
  const users = [{ email: ' Boss@KCL.in ', role: 'Owner' }, { email: 'x@y.z', role: 'admin' }];
  assert.deepEqual(findUser(users, 'boss@kcl.in'), { email: 'boss@kcl.in', role: 'owner', manager_id: '' });
  assert.equal(findUser(users, 'x@y.z'), null);
  assert.equal(findUser(users, 'nobody@y.z'), null);
});

function fakeWriter() {
  const calls: unknown[][] = [];
  return {
    calls,
    appendRow: async (...a: unknown[]) => { calls.push(['append', ...a]); },
    appendRows: async (...a: unknown[]) => { calls.push(['appendRows', ...a]); },
    updateWhere: async (t: string, _w: unknown, p: unknown) => { calls.push(['update', t, p]); },
    updateMany: async (t: string, edits: { patch: unknown }[]) => { edits.forEach(e => calls.push(['update', t, e.patch])); },
    setPassword: async (e: string) => { calls.push(['password', e]); },
  };
}
const owner = { email: 'x@y.z', role: 'owner' as const, manager_id: '' };
const emp = { employee_id: 'E9', name: 'New', phone: '98400 12345', designation: 'Tester', shift_type: 'Rotating', current_shift: 'b',
  weekly_off: 'sun', night_eligible: 'Y', reporting_manager: 'SCM Head' };

test('admin: add/edit a person with per-field audit rows, 91 added, never delete', async () => {
  const w = fakeWriter();
  const [add] = await applyAction({ action: 'employee.save', isNew: true, employee: emp }, snap, owner, w);
  assert.equal(add.action, 'employee.add');
  assert.deepEqual(w.calls[0].slice(0, 2), ['append', 'People']);
  const row = w.calls[0][2] as Record<string, string>;
  assert.deepEqual([row.phone, row.current_shift, row.weekly_off, row.active], ['919840012345', 'B', 'Sun', 'Y']); // tidied
  await assert.rejects(applyAction({ action: 'employee.save', isNew: true, employee: { ...emp, employee_id: 'E1' } }, snap, owner, w), /already exists/);
  const edit = await applyAction({ action: 'employee.save', employee: { ...snap.People[0], name: 'A2', active: 'yes' } }, snap, owner, w);
  assert.deepEqual(edit, [{ action: 'employee.edit', target: 'E1', field: 'name', old_value: 'A', new_value: 'A2' }]);
  assert.deepEqual(w.calls.at(-1), ['update', 'People', { name: 'A2' }]); // only changed cells are written
  const [off] = await applyAction({ action: 'employee.active', employee_id: 'E1', active: false }, snap, owner, w);
  assert.deepEqual(w.calls.at(-1), ['update', 'People', { active: 'N' }]);
  assert.deepEqual([off.action, off.old_value, off.new_value], ['employee.deactivate', 'Y', 'N']);
});

test('admin: input validation', async () => {
  const w = fakeWriter();
  for (const bad of [{ phone: 'call me' }, { phone: '12345' }, { current_shift: 'Z' }, { shift_type: 'Sometimes' },
    { weekly_off: 'Funday' }, { employee_id: 'a b' }, { name: '' }]) {
    await assert.rejects(applyAction({ action: 'employee.save', isNew: true, employee: { ...emp, ...bad } }, snap, owner, w), BadRequest);
  }
  await assert.rejects(applyAction({ action: 'nope' }, snap, owner, w), BadRequest);
  await assert.rejects(applyAction(null, snap, owner, w), BadRequest);
  assert.equal(w.calls.length, 0);
});

test('admin: form toggle and users, with self-lockout guard', async () => {
  const w = fakeWriter();
  const [f] = await applyAction({ action: 'form.set', open: false }, snap, owner, w);
  assert.deepEqual([f.action, f.old_value, f.new_value, w.calls[0]], ['form.close', 'yes', 'no', ['update', 'Settings', { value: 'no' }]]);
  await applyAction({ action: 'form.set', open: true }, { ...snap, Settings: [] }, owner, w);
  assert.deepEqual(w.calls[1], ['append', 'Settings', { key: 'form_open', value: 'yes' }]);
  await assert.rejects(applyAction({ action: 'user.save', email: 'm@k.in', role: 'manager' }, snap, owner, w), /manager ID/);
  await assert.rejects(applyAction({ action: 'user.save', email: 'm@k.in', role: 'admin' }, snap, owner, w), /Role/);
  await assert.rejects(applyAction({ action: 'user.active', email: 'X@y.z', active: false }, snap, owner, w), /yourself/);
  await assert.rejects(applyAction({ action: 'user.remove', email: 'm@k.in' }, snap, owner, w), /Unknown action/); // no deletes
  const users = [{ email: 'm@k.in', role: 'manager', manager_id: 'M1', active: '' }];
  const [dis] = await applyAction({ action: 'user.active', email: 'M@K.in', active: false }, { ...snap, Users: users }, owner, w);
  assert.deepEqual([dis.action, dis.old_value, dis.new_value, w.calls.at(-1)], ['user.disable', 'Y', 'N', ['update', 'Users', { active: 'N' }]]);
  assert.ok(findUser(users, 'm@k.in'), 'blank active = enabled');
  assert.equal(findUser([{ ...users[0], active: 'N' }], 'm@k.in'), null, 'disabled login is refused, sessions included');
  await assert.rejects(applyAction({ action: 'user.save', email: 'x@y.z', role: 'md' }, snap, owner, w), /own owner role/);
  await assert.rejects(applyAction({ action: 'user.save', email: 'm@k.in', role: 'manager', manager_id: 'M3' }, snap, owner, w), /needs a password/);
  await assert.rejects(applyAction({ action: 'user.save', email: 'm@k.in', role: 'manager', manager_id: 'M3', password: 'short' }, snap, owner, w), /at least 10/);
  const [u] = await applyAction({ action: 'user.save', email: 'M@K.in', role: 'manager', manager_id: 'SCM Head', password: 'Secret#Pass2026' }, snap, owner, w);
  assert.deepEqual([u.target, u.new_value], ['m@k.in', 'role=manager manager_id=SCM Head (password set)']);
  assert.deepEqual(w.calls.slice(-2).map(c => c[0]), ['password', 'append']); // Supabase first, then the sheet
  assert.ok(!JSON.stringify(w.calls).includes('Secret#Pass2026'), 'password never written to the sheet');
  const [reset] = await applyAction({ action: 'user.save', email: 'x@y.z', role: 'owner', password: 'Another#Pass2026' }, snap, owner, w);
  assert.equal(reset.action, 'user.edit');
  const [un] = await applyAction({ action: 'user.unlock', email: 'X@Y.Z' }, snap, owner, w);
  assert.deepEqual([un.action, w.calls.at(-1)], ['user.unlock', ['update', 'Users', { failed_logins: '0', locked_until: '' }]]);
  await assert.rejects(applyAction({ action: 'user.unlock', email: 'no@one.x' }, snap, owner, w), /not found/);
});

test('demo messages follow the bot: reminders stop once submitted, follow-up only if not submitted', () => {
  const s = makeDemo(new Date('2026-12-12T18:00:00Z')); // 23:30 IST: Night shift of the 12th still running
  const dl = new Map(s.Employees.map(e => [e.employee_id, e.deadline]));
  assert.ok(!s.Submissions.some(x => x.date === T && dl.get(x.employee_id) === '06:00'), 'running night shift not scored');
  for (const sub of s.Submissions) {
    const msgs = s.Messages.filter(m => m.employee_id === sub.employee_id && shiftOf(dl.get(m.employee_id)!, m.timestamp)?.date === sub.date);
    if (sub.status === 'Not submitted') assert.deepEqual(msgs.map(m => m.type), ['reminder_30', 'reminder_15', 'reminder_5', 'followup']);
    else {
      assert.ok(msgs.every(m => m.type !== 'followup' && m.timestamp <= sub.submitted_at), `${sub.employee_id} ${sub.date}`);
    }
  }
  assert.ok(s.Submissions.every(x => ['On time', 'Late', 'Not submitted'].includes(x.status)));
});

import { rankings, topBottom } from './metrics.ts';
test('rankings: score, tie-breaks, inactive and no-data excluded; top/bottom never overlap', () => {
  const emps = ['A', 'B', 'C', 'D'].map(id => ({ employee_id: id, name: id, active: id === 'D' ? 'no' : 'yes' }));
  const s = (id: string, date: string, status: string, done = '5') => ({ employee_id: id, date, status, tasks_done: done, tasks_total: '5' });
  const subs = [s('A', T, 'On time'), s('A', '2026-12-11', 'Late'), s('B', T, 'On time', '4'), s('B', '2026-12-11', 'Late'),
    s('C', T, 'Not submitted', '0'), s('D', T, 'On time'), s('A', '2026-01-01', 'Not submitted')];
  const r = rankings(emps, subs, '2026-12-01', T);
  assert.deepEqual(r.map(x => [x.employee.employee_id, x.score, x.pct]), [['A', 75, 100], ['B', 75, 90], ['C', 0, 0]]);
  assert.deepEqual(topBottom([1, 2, 3, 4, 5, 6, 7], 3), { top: [1, 2, 3], bottom: [7, 6, 5] });
  assert.deepEqual(topBottom([1, 2, 3, 4], 3), { top: [1, 2, 3], bottom: [4] });
});

import { afterFailure, lockedUntil, MAX_FAILS } from './auth.ts';
import { feedbackViews } from './metrics.ts';

test('lockout: locks on the 5th wrong password for 15 minutes, then the count starts again', () => {
  const now = new Date('2026-12-12T04:30:00Z'); // 10:00 IST
  let row: Record<string, string> = { email: 'a@b.c', failed_logins: '', locked_until: '' };
  for (let i = 1; i < MAX_FAILS; i++) {
    row = { ...row, ...afterFailure(row, now) };
    assert.deepEqual([row.failed_logins, row.locked_until], [String(i), '']);
  }
  row = { ...row, ...afterFailure(row, now) };
  assert.deepEqual([row.failed_logins, row.locked_until], ['5', '2026-12-12 10:15:00']);
  assert.equal(lockedUntil(row, now), '2026-12-12 10:15:00');
  assert.equal(lockedUntil(row, new Date('2026-12-12T04:46:00Z')), null); // 10:16 IST: lock over
  assert.deepEqual(afterFailure(row, new Date('2026-12-12T04:46:00Z')), { failed_logins: '1', locked_until: '' });
  assert.equal(lockedUntil({ locked_until: '' }, now), null);
});

test('feedbackViews: one OtherWork row per line, bullets dropped; feedback only when rating or suggestion filled', () => {
  const v = feedbackViews([
    { Timestamp: '2026-12-12 10:00:00', 'Employee ID': ' E1 ', 'Other work': '1. Stock count\r\n- Billing\n\n5 boxes moved', Rating: '4', Suggestion: '' },
    { Timestamp: '2026-12-12 11:00:00', 'Employee ID': 'E2', 'Other work': '', Rating: '', Suggestion: '' },
    { Timestamp: '2026-12-12 12:00:00', 'Employee ID': 'E3', 'Other work': '', Rating: '7', Suggestion: 'More chairs' },
  ]);
  assert.deepEqual(v.OtherWork.map(r => [r.employee_id, r.date, r.work]),
    [['E1', '2026-12-12', 'Stock count'], ['E1', '2026-12-12', 'Billing'], ['E1', '2026-12-12', '5 boxes moved']]);
  assert.deepEqual(v.Feedback.map(r => [r.employee_id, r.rating, r.suggestion]), [['E1', '4', ''], ['E3', '', 'More chairs']]);
});

import { shiftOf } from './time.ts';
import type { Row } from './schema.ts';
test('shiftOf: night 22:00-06:00 is dated by its start; on time to 06:00, late until the next start', () => {
  const at = (t: string) => { const x = shiftOf('06:00', t)!; return [x.date, x.left >= 0 ? 'On time' : 'Late', x.left]; };
  assert.deepEqual(at('2026-12-13 23:00'), ['2026-12-13', 'On time', 420]);
  assert.deepEqual(at('2026-12-14 00:00'), ['2026-12-13', 'On time', 360]); // midnight
  assert.deepEqual(at('2026-12-14 02:00'), ['2026-12-13', 'On time', 240]);
  assert.deepEqual(at('2026-12-14 05:59'), ['2026-12-13', 'On time', 1]);
  assert.deepEqual(at('2026-12-14 06:00'), ['2026-12-13', 'On time', 0]);
  assert.deepEqual(at('2026-12-14 06:01'), ['2026-12-13', 'Late', -1]);
  assert.deepEqual(at('2026-12-14 21:59'), ['2026-12-13', 'Late', -959]); // still before the next night shift
  assert.deepEqual(at('2026-12-14 22:00'), ['2026-12-14', 'On time', 480]);
  // Evening 14-22 submitting after midnight: late, for the evening it started.
  assert.deepEqual(shiftOf('22:00', '2026-12-14 00:30'), { date: '2026-12-13', start: '2026-12-13 14:00', left: -150 });
  assert.equal(shiftOf('22:00', '2026-12-13 22:00')!.left, 0);
  // Morning 06-14 at 05:59: late for yesterday's morning shift.
  assert.deepEqual(shiftOf('14:00', '2026-12-14 05:59'), { date: '2026-12-13', start: '2026-12-13 06:00', left: -959 });
  assert.equal(shiftOf('', '2026-12-14 05:59'), null);
});

test('night shift on the dashboard: pending under the start date, never missed before 06:00', () => {
  const emps = [{ employee_id: 'N1', name: 'N', active: 'yes', deadline: '06:00', shift: 'Night', tasks_total: '5' }];
  const snapN = { Employees: emps, Submissions: [] as Row[], Responses: [] as Row[] };
  for (const now of ['2026-12-13 23:00', '2026-12-14 00:00', '2026-12-14 02:00', '2026-12-14 05:59']) {
    assert.deepEqual(upcoming(emps, [], now).map(u => u.date), ['2026-12-13'], now);
    assert.deepEqual(dailyLog(snapN, '2026-12-13', '2026-12-14', now).map(r => [r.date, r.status]), [['2026-12-13', 'Pending']], now);
    assert.equal(dayCounts('2026-12-13', emps, [], now).pending, 1, now);
    assert.equal(dayCounts('2026-12-14', emps, [], now).pending, 0, now);
  }
  // 06:01, bot has not run yet: still pending (overdue), never shown as missed by the dashboard itself.
  assert.deepEqual(upcoming(emps, [], '2026-12-14 06:01').map(u => [u.date, u.minutesLeft]), [['2026-12-13', -1]]);
  // A 02:00 submission is logged on the 13th, with its form reason.
  const sub = { employee_id: 'N1', date: '2026-12-13', status: 'On time', tasks_done: '5', tasks_total: '5', submitted_at: '02:00' };
  const resp = { timestamp: '2026-12-14 02:00:00', employee_id: 'N1', shift_date: '2026-12-13', reason: 'Power cut' };
  const log = dailyLog({ Employees: emps, Submissions: [sub], Responses: [resp] }, '2026-12-13', '2026-12-13', '2026-12-14 02:05');
  assert.deepEqual(log.map(r => [r.date, r.status, r.reason]), [['2026-12-13', 'On time', 'Power cut']]);
  // Once that shift has a row, the next one (starting the 14th at 22:00) is what is upcoming.
  assert.deepEqual(upcoming(emps, [sub], '2026-12-14 07:00').map(u => [u.date, u.minutesLeft]), [['2026-12-14', 1380]]);
});

// ---- New tabs: People view, working days, phones, real shift starts ----
import { employeesView, normalizePhone, parseDays, worksOn } from './people.ts';
import { TABS } from './schema.ts';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('schema.ts tabs and columns match Structure.gs exactly', () => {
  const src = readFileSync(new URL('../apps-script/Structure.gs', import.meta.url), 'utf8');
  const gs = vm.runInNewContext(src + '\n;TABS') as Record<string, { cols: string[] }>;
  assert.deepEqual(Object.keys(TABS), Object.keys(gs));
  for (const t of Object.keys(gs)) assert.deepEqual([...TABS[t as keyof typeof TABS]], [...gs[t].cols], t);
});

test('parseDays / worksOn: ranges, names, wrap-around, weekly off and holidays', () => {
  assert.deepEqual(parseDays('Mon-Sat'), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  assert.deepEqual(parseDays('Monday - Saturday'), parseDays('Mon-Sat'));
  assert.deepEqual(parseDays('Mon, Wed,fri'), ['Mon', 'Wed', 'Fri']);
  assert.deepEqual(parseDays('Fri-Mon'), ['Sun', 'Mon', 'Fri', 'Sat']);
  assert.equal(parseDays('').length, 7);
  assert.equal(parseDays('whenever').length, 7); // unreadable: every day, never silently none
  const e = { works: 'Mon,Tue,Wed,Thu,Fri,Sat', holidays: '2026-12-25' };
  assert.equal(worksOn(e, '2026-12-13'), false); // a Sunday
  assert.equal(worksOn(e, '2026-12-14'), true);
  assert.equal(worksOn(e, '2026-12-25'), false); // holiday
  assert.equal(worksOn({}, '2026-12-13'), true); // old rows: always
});

test('normalizePhone: 91 added to 10-digit mobiles only; decimals and spaces cleaned', () => {
  assert.deepEqual(normalizePhone('98400 12345'), { phone: '919840012345', added91: true });
  assert.deepEqual(normalizePhone(9840012345.0), { phone: '919840012345', added91: true });
  assert.deepEqual(normalizePhone('919840012345'), { phone: '919840012345', added91: false });
  assert.deepEqual(normalizePhone('+91 98400 12345'), { phone: '919840012345', added91: false });
  for (const bad of ['12345', '5840012345', '', null, '0919840012345']) assert.equal(normalizePhone(bad).phone, '', String(bad));
});

test('employeesView: shift, deadline, tasks, form link and tracking resolved from the new tabs', () => {
  const v = employeesView({
    People: [
      { employee_id: '70160', name: 'R', designation: 'Shift Incharge', shift_type: 'Rotating', current_shift: 'B', weekly_off: 'Tue', active: 'Y', reporting_manager: 'SCM Head' },
      { employee_id: '70184', name: 'G', designation: 'shift incharge', shift_type: 'General', active: '' },
      { employee_id: '70200', name: 'N', designation: 'Trainee', shift_type: 'General', active: 'N' },
      { employee_id: '70300', name: 'X', designation: 'Shift Incharge', shift_type: 'Rotating', current_shift: '', active: 'Y' },
      { employee_id: '', name: 'no id' },
    ],
    Shifts: [{ shift: 'General', start: '09:00', end: '17:30', deadline: '', working_days: 'Mon-Sat', active: 'Y' },
      { shift: 'B', start: '14:00', end: '22:00', deadline: '22:30', working_days: 'Mon-Sat', active: 'Y' }],
    Roles: [{ role_id: 'R001', name: 'Shift Incharge', active: 'Y' }, { role_id: 'R002', name: 'Trainee', active: 'Y' }],
    Checklists: [{ checklist_id: 'CL001', name: 'Open', active: 'Y' }, { checklist_id: 'CL002', name: 'Close', active: 'Y' }],
    Tasks: [{ task_id: 'T1', checklist_id: 'CL001', order: '1', task: 'a', active: 'Y' }, { task_id: 'T2', checklist_id: 'CL002', order: '1', task: 'b', active: 'Y' },
      { task_id: 'T3', checklist_id: 'CL001', order: '2', task: 'old', active: 'N' }],
    Assignments: [{ checklist_id: 'CL001', role_id: 'R001', active: 'Y' }, { checklist_id: 'CL002', role_id: 'R001', active: '' }],
    Forms: [{ role_id: 'R001', role: 'Shift Incharge', prefill_url: 'https://f/?e={employee_id}' }],
    Holidays: [{ date: '2026-12-25' }],
  });
  const by = Object.fromEntries(v.map(e => [e.employee_id, e]));
  assert.equal(v.length, 4); // the row without an ID is left out
  assert.deepEqual([by['70160'].shift, by['70160'].start, by['70160'].deadline, by['70160'].tasks_total, by['70160'].manager_id],
    ['B', '14:00', '22:30', '2', 'SCM Head']);
  assert.equal(by['70160'].works, 'Mon,Wed,Thu,Fri,Sat'); // Tuesday off
  assert.equal(by['70160'].form_link, 'https://f/?e=70160');
  assert.deepEqual([by['70184'].shift, by['70184'].deadline, by['70184'].active, by['70184'].tracked], ['General', '17:30', 'yes', 'yes']);
  assert.deepEqual([by['70200'].active, by['70200'].tracked, by['70200'].untracked], ['no', 'no', 'no checklist']); // a role, no tasks
  assert.deepEqual([by['70184'].role_id, by['70184'].designation], ['R001', 'Shift Incharge'], 'matched by name, case ignored');
  assert.deepEqual([by['70300'].tracked, by['70300'].untracked], ['no', 'no shift']);
  // Untracked people are never pending.
  assert.deepEqual(upcoming(v, [], '2026-12-14 10:00').map(u => u.employee.employee_id).sort(), ['70160', '70184']);
});

test('shiftOf with a real start: General 09:00-17:30 is 8.5 h; a 09:10 submission is today, on time', () => {
  assert.deepEqual(shiftOf('17:30', '2026-12-14 09:10', '09:00'), { date: '2026-12-14', start: '2026-12-14 09:00', left: 500 });
  assert.deepEqual(shiftOf('17:30', '2026-12-14 08:59', '09:00')!.date, '2026-12-13'); // before the start: yesterday's, late
  assert.equal(shiftOf('17:30', '2026-12-14 17:31', '09:00')!.left, -1);
  assert.deepEqual(shiftOf('06:00', '2026-12-14 02:00', '22:00'), shiftOf('06:00', '2026-12-14 02:00')); // 8 h: same as before
  // Deadline later than the shift end (B 14:00-22:00, deadline 22:30): on time until 22:30.
  assert.equal(shiftOf('22:30', '2026-12-14 22:20', '14:00')!.left, 10);
});

test('dashboard skips days off: no pending on a Sunday or a holiday', () => {
  const e = { employee_id: 'G1', name: 'G', active: 'yes', tracked: 'yes', start: '09:00', deadline: '17:30',
    works: 'Mon,Tue,Wed,Thu,Fri,Sat', holidays: '2026-12-25' };
  assert.equal(dayCounts('2026-12-13', [e], [], '2026-12-13 12:00').pending, 0); // Sunday
  assert.equal(dayCounts('2026-12-14', [e], [], '2026-12-14 12:00').pending, 1);
  assert.equal(dayCounts('2026-12-25', [e], [], '2026-12-25 12:00').pending, 0); // holiday
  assert.deepEqual(upcoming([e], [], '2026-12-13 12:00'), []);
});

// ---- Workbook import (synthetic workbook shaped like KCL's) ----
import { diffWithSheet, planImport } from './workbook.ts';

const WB = {
  Instructions: [['How to fill']],
  Shifts: [['Shift timings'], ['Fill yellow cells.'],
    ['Shift', 'Shift start time', 'Shift end time', 'Activity sheet submission deadline', 'Days worked (e.g. Mon–Sat)', 'Remarks'],
    ['General', '09:00', '17:30', null, 'Monday - Saturday'], ['C', '22:00', '06:00', null, 'Monday - Saturday']],
  Employees: [['Employee list'], ['One row per employee.'], ['Shift type: ...'],
    ['Sl No', 'Employee ID', 'Employee name', 'WhatsApp number (with 91)', 'Designation', 'Department', 'Shift type',
      'Current shift this week (Rotating only)', 'Weekly off day', 'Can work C (night) shift? Y/N', 'Reporting manager', 'Active (Y/N)'],
    [1, 70184.0, 'Secret Name', '9876543210', 'Incharge', 'OPS', 'General', 'G', null, null, 'SCM Head', 'Y'],
    [2, 70185, 'Other Name', 9876543211.0, 'Trainee', 'OPS', 'Rotating', 'C', null, 'Y', 'GM', 'Y'],
    [3, null, 'No Id', '9876543212', 'Trainee', 'OPS', 'General', null, null, null, 'GM', 'Y'],
    [4, 70186, 'Short Phone', '98765', 'Incharge', 'OPS', 'General', null, null, null, 'scm head', 'N'],
    [5, 70184, 'Dup', '919876543213', 'Incharge', 'OPS', 'General', null, null, null, 'SCM Head', 'Y'],
    [6, 70187, 'No Phone', null, 'Incharge', 'OPS', 'Rotating', null, null, null, 'Operation head', 'Y']],
  Managers: [['Summary recipients'], ['These people...'], ['Role', 'Name', 'WhatsApp number (with 91)', 'Receive summary for shifts', 'Remarks'],
    ['SCM Head', 'Manager Name', '9790936201', 'All shifts']],
  Checklists: [['Checklist tasks'], ['...'], ['Designation', 'Task Sl No', 'Responsibility / task', 'Frequency', 'Applies to shifts', 'Mandatory (Y/N)', 'Remarks'],
    ['Incharge', 1.0, 'Share stock, opening and closing', 'Daily', 'All', 'Y'], ['Incharge', 2, 'Trip times', 'daily', 'All', 'N'],
    ['Incharge', 2, 'Duplicate number', 'Daily', 'All', 'N'], ['Incharge', 3, 'Odd one', 'Hourly', 'All', 'X'], ['Incharge', 4, null, null, null, null]],
  'Approved Leave': [['Employee name', 'From', 'To']],
  Settings: [['Preferences'], ['...'], ['Question', 'Answer'], ['First reminder – how many minutes before the deadline?', 30],
    ['Follow-up – how many minutes after the deadline?', 10], ["Should the employee's reporting manager also get the follow-up if the sheet is missing?", 'Yes']],
};

test('planImport: maps the workbook, adds 91, never puts a name or phone in a note', () => {
  const p = planImport(WB);
  assert.deepEqual(p.People.map(r => [r.employee_id, r.phone, r.current_shift, r.active]), [
    ['70184', '919876543210', 'General', 'Y'], ['70185', '919876543211', 'C', 'Y'], ['70186', '', '', 'N'], ['70187', '', '', 'Y']]);
  assert.deepEqual(p.Shifts.map(s => [s.shift, s.start, s.end, s.deadline, s.working_days]),
    [['General', '09:00', '17:30', '', 'Mon-Sat'], ['C', '22:00', '06:00', '', 'Mon-Sat']]);
  assert.deepEqual(p.Managers.map(m => [m.title, m.phone, m.summary_shifts]), [['SCM Head', '919790936201', 'All shifts']]);
  assert.deepEqual(p.Checklists.map(t => [t.task_no, t.frequency, t.mandatory]), [['1', 'Daily', 'Y'], ['2', 'Daily', 'N'], ['3', '', '']]);
  const notes = [...p.problems, ...p.changes].map(n => `${n.sheet}|${n.row}|${n.id}|${n.text}`).join('\n');
  for (const secret of ['Secret Name', 'Other Name', 'No Id', 'Short Phone', 'Manager Name', '98765', '9876543210', '9790936201']) {
    assert.ok(!notes.includes(secret), `note leaks ${secret}`);
  }
  const has = (sheet: string, row: number, id: string, re: RegExp) =>
    assert.ok([...p.problems, ...p.changes].some(n => n.sheet === sheet && n.row === row && n.id === id && re.test(n.text)), `${sheet} ${row} ${id} ${re}`);
  has('Employees', 5, '70184', /added 91/);
  has('Employees', 5, '70184', /"G" written as "General"/);
  has('Employees', 6, '70185', /added 91/);
  has('Employees', 7, '', /no employee ID/);
  has('Employees', 8, '70186', /not a valid mobile number \(5 digits\)/);
  has('Employees', 9, '70184', /duplicate employee ID \(first on row 5\)/);
  has('Employees', 10, '70187', /Rotating, but no current shift, weekly off, night shift/);
  has('Employees', 6, '70185', /Rotating, but no weekly off/);
  has('Employees', 0, '70185', /"GM" is not a role in Managers/);
  has('Employees', 0, '70185', /"Trainee" has no checklist/);
  has('Managers', 4, 'SCM Head', /added 91/);
  has('Employees', 10, '70187', /"Operation head" -> "Operations Head"/);
  assert.equal(p.People.find(r => r.employee_id === '70187')?.reporting_manager, 'Operations Head');
  has('Shifts', 4, 'General', /"Monday - Saturday" written as "Mon-Sat"/);
  has('Checklists', 6, 'Incharge #2', /duplicate task number/);
  has('Checklists', 7, 'Incharge #3', /frequency "Hourly"/);
  assert.ok(!p.problems.some(n => /"scm head"/i.test(n.text)), 'manager match ignores case');
  assert.ok(p.skipped.some(s => s.startsWith('Approved Leave: lists people by name')));
  assert.ok(p.skipped.some(s => /Settings: .*same as the Reminders tab defaults/.test(s)));
});

test('diffWithSheet: appends only new keys, never overwrites, lists differences', () => {
  const planned = [{ shift: 'General', start: '09:00', end: '17:30', deadline: '', working_days: 'Mon-Sat', active: 'Y' },
    { shift: 'C', start: '22:00', end: '06:00', deadline: '', working_days: 'Mon-Sat', active: 'Y' },
    { shift: 'X', start: '01:00', end: '02:00', deadline: '', working_days: 'All', active: 'Y' }];
  const existing = [{ shift: 'general', start: '09:00', end: '17:30', deadline: '', working_days: 'Mon-Sat', active: 'Y' },
    { shift: 'C', start: '22:00', end: '06:30', deadline: '', working_days: 'Mon-Sat', active: 'Y' }];
  const d = diffWithSheet('Shifts', planned, existing);
  assert.deepEqual([d.add.map(r => r.shift), d.same, d.different], [['X'], ['general'], [{ id: 'c', fields: ['end'] }]]);
});

// ---------- WhatsApp controls ----------
import { seal, unseal } from './secret.ts';
import { botAuthorized, checkBotMessage, checkInput, goLiveBlocker, type WaConfig } from './whatsapp.ts';

test('secret: token sealed with WA_ENC_KEY round-trips; a changed value or another key fails', () => {
  process.env.WA_ENC_KEY = Buffer.alloc(32, 7).toString('base64');
  const s = seal('EAAG-test_token_1234567890');
  assert.ok(!s.includes('EAAG'), 'never stored in the clear');
  assert.notEqual(seal('EAAG-test_token_1234567890'), s, 'fresh IV each time');
  assert.equal(unseal(s), 'EAAG-test_token_1234567890');
  const [v, iv, tag, body] = s.split('.');
  assert.throws(() => unseal([v, iv, tag, Buffer.from('tampered').toString('base64') + body].join('.')));
  process.env.WA_ENC_KEY = Buffer.alloc(32, 8).toString('base64');
  assert.throws(() => unseal(s));
  delete process.env.WA_ENC_KEY;
  assert.throws(() => seal('x'), /WA_ENC_KEY/);
});

test('whatsapp: Go live is locked until a test since the last save AND a recent bot ping; input checks', () => {
  const now = Date.parse('2026-12-13T12:00:00.000Z');
  const c: WaConfig = { phone_id: '123456789012345', waba_id: '998877665544', api_version: 'v21.0', language: 'en',
    token_enc: 'v1.x.y.z', token_hint: '…7890', app_secret_enc: '', app_secret_hint: '', verify_token_enc: '', verify_token_hint: '',
    saved_at: '2026-12-13T10:00:00.000Z', tested_at: null, tested_to: null, bot_seen_at: null };
  assert.match(goLiveBlocker(null, now, false), /Save/);
  assert.match(goLiveBlocker(c, now, false), /test message/);
  assert.match(goLiveBlocker({ ...c, tested_at: '2026-12-13T09:59:00.000Z' }, now, false), /test message/, 'test from before the last save');
  const tested = { ...c, tested_at: '2026-12-13T10:05:00.000Z' };
  assert.match(goLiveBlocker(tested, now, false), /bot has not reached/, 'send path not proven yet');
  assert.match(goLiveBlocker({ ...tested, bot_seen_at: '2026-12-13T09:00:00.000Z' }, now, false), /bot has not reached/, '3 h ago is stale');
  assert.equal(goLiveBlocker({ ...tested, bot_seen_at: '2026-12-13T11:10:00.000Z' }, now, false), '');
  const ok = { phone_id: ' 123456789012345 ', waba_id: '998877665544', api_version: 'v21.0', token: '', language: 'en_US', app_secret: '', verify_token: '' };
  assert.deepEqual(checkInput(ok, c), { ...ok, phone_id: '123456789012345' }, 'blank secrets keep the stored ones');
  for (const bad of [{ phone_id: 'abc' }, { waba_id: '' }, { api_version: '21' }, { token: 'has spaces in it and more' }, { language: 'English' },
    { app_secret: 'not hex!' }, { verify_token: 'short' }]) {
    assert.throws(() => checkInput({ ...ok, token: 'x'.repeat(30), ...bad }, null), JSON.stringify(bad));
  }
  assert.throws(() => checkInput(ok, null), /Paste/, 'no stored token and none given');
});

test('bot send path: secret checked in constant time; only the template chosen for the kind, exact parameters, Indian mobiles', () => {
  const secret = 'k'.repeat(40);
  assert.equal(botAuthorized('Bearer ' + secret, secret), true);
  assert.equal(botAuthorized('Bearer ' + secret + 'x', secret), false);
  assert.equal(botAuthorized(null, secret), false);
  assert.equal(botAuthorized('Bearer short', 'short'), false, 'a short BOT_SECRET is refused outright');
  const settings = [{ key: 'template_alert', value: 'kcl_alert_v2' }];
  const reminders = [{ rule_id: 'RM001', minutes: '20', when: 'Before deadline', send_to: 'Employee', active: 'Y', template: 'kcl_early' }];
  const allowed = allowedTemplates(settings, reminders);
  const msg = { to: '919840012345', kind: 'reminder', template: 'checklist_reminder', params: ['A  B', '06:00', 'https://f'] };
  assert.deepEqual(checkBotMessage(msg, allowed), { ...msg, params: ['A B', '06:00', 'https://f'] });
  assert.equal(checkBotMessage({ ...msg, template: 'kcl_early' }, allowed).template, 'kcl_early', 'a rule\u2019s own template');
  assert.equal(checkBotMessage({ ...msg, kind: 'alert', template: 'kcl_alert_v2', params: ['A', 'E1', '06:00'] }, allowed).kind, 'alert');
  for (const bad of [{ to: '9840012345' }, { to: '915840012345' }, { template: 'marketing_blast' }, { kind: 'test' }, { kind: 'alert' },
    { template: 'checklist_manager_alert', kind: 'alert' }, { params: ['A', '06:00'] }, { params: ['A', '', 'x'] }, { params: ['A', '06:00', 'x'.repeat(1001)] }]) {
    assert.throws(() => checkBotMessage({ ...msg, ...bad }, allowed), JSON.stringify(bad));
  }
});

// ---------- Admin Panel: reminders, Meta, webhook, send actions ----------
import { addMinutes, allowedTemplates, parseRules, parseSendTo, plannedMessages, renderBody } from './reminders.ts';
import { applyReminderAction } from './reminderAdmin.ts';
import { explainMetaError, fakeMeta, statusesFrom, validSignature, webhookUpdates } from './meta.ts';
import { checkNewTemplate, deliver, retry, sendNow } from './waActions.ts';
import { mergeStatuses } from './whatsapp.ts';
import { createHmac } from 'node:crypto';

test('reminder rules: recipients read in any old or new spelling; bad rows explained, not dropped', () => {
  assert.deepEqual(parseSendTo('Employee + manager'), { employee: true, manager: true, md: false });
  assert.deepEqual(parseSendTo('manager, MD'), { employee: false, manager: true, md: true });
  assert.equal(parseSendTo('Boss'), null);
  const r = parseRules([
    { _row: '2', rule_id: 'RM001', minutes: '10', when: 'After deadline', send_to: 'Employee + Manager + MD', active: 'Y', template: '' },
    { _row: '3', rule_id: 'RM002', minutes: '30', when: 'Before deadline', send_to: 'Employee', active: 'N', template: 'kcl_x' },
    { _row: '4', rule_id: 'RM003', minutes: '0', when: 'Before deadline', send_to: 'Employee', active: 'Y' },
    { _row: '5', rule_id: 'RM004', minutes: '5', when: 'Before deadline', send_to: 'Everyone', active: 'Y' },
    { _row: '6' },
  ]);
  assert.deepEqual(r.map(x => [x.rule_id, x.offset, x.active, x.problem]), [
    ['RM002', -30, false, ''], ['RM004', -5, true, 'send to must be Employee, Manager and/or MD'],
    ['RM003', -0, true, 'minutes must be a whole number from 1 to 720'], ['RM001', 10, true, '']]);
  assert.equal(addMinutes('2026-12-14 23:50:00', 20), '2026-12-15 00:10');
});

test('upcoming messages: per pending person and rule, right recipient, template and values; a submission cancels them', () => {
  const e = { employee_id: 'E1', name: 'Ravi', phone: '9840012345', active: 'yes', tracked: 'yes', deadline: '17:30', start: '09:00',
    shift: 'General', manager_id: 'M1', form_link: 'https://f?e=E1', works: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat' };
  const s = { Employees: [e], Submissions: [] as Row[], Managers: [{ title: 'M1', phone: '919000000001', active: 'Y' }],
    Settings: [{ key: 'md_phone', value: '919876500000' }, { key: 'template_alert', value: 'kcl_alert_v2' }],
    Reminders: [{ rule_id: 'RM001', minutes: '30', when: 'Before deadline', send_to: 'Employee', active: 'Y', template: '' },
      { rule_id: 'RM002', minutes: '10', when: 'After deadline', send_to: 'Manager + MD', active: 'Y', template: '' },
      { rule_id: 'RM003', minutes: '60', when: 'Before deadline', send_to: 'Employee', active: 'N', template: '' }] };
  const p = plannedMessages(s, '2026-12-14 16:45:00');
  assert.deepEqual(p.map(x => [x.at, x.recipient, x.phone, x.template, x.params.join('|')]), [
    ['2026-12-14 17:00', 'employee', '919840012345', 'checklist_reminder', 'Ravi|17:30|https://f?e=E1'],
    ['2026-12-14 17:40', 'manager', '919000000001', 'kcl_alert_v2', 'Ravi|E1|17:30'],
    ['2026-12-14 17:40', 'md', '919876500000', 'kcl_alert_v2', 'Ravi|E1|17:30']]);
  assert.equal(plannedMessages(s, '2026-12-14 17:05:00').length, 2, 'the 30-min reminder is past');
  assert.equal(plannedMessages({ ...s, Submissions: [{ employee_id: 'E1', date: '2026-12-14', status: 'On time' }] }, '2026-12-14 16:45:00').length, 0);
  assert.equal(renderBody('Hi {{1}}, due {{2}} {{4}}', ['Ravi', '17:30']), 'Hi Ravi, due 17:30 {{4}}', 'a missing value stays visible');
});

test('reminder editor: add, edit, switch off, settings; validated on the server; audited; no deletes', async () => {
  const s = { ...snap, Reminders: [{ _row: '2', rule_id: 'RM001', minutes: '30', when: 'Before deadline', send_to: 'Employee', active: 'Y', template: '' }],
    Settings: [{ key: 'template_alert', value: 'old_alert' }] };
  const w = fakeWriter();
  const run = (b: Record<string, unknown>) => applyAction(b, s, owner, w);
  const [add] = await run({ action: 'reminder.save', minutes: 15, when: 'after', to: { employee: true, md: true }, template: '' });
  assert.deepEqual([add.target, w.calls.at(-1)], ['RM002', ['append', 'Reminders', { rule_id: 'RM002', minutes: '15', when: 'After deadline',
    send_to: 'Employee + MD', template: '', active: 'Y' }]]);
  const edit = await run({ action: 'reminder.save', rule_id: 'RM001', minutes: 45, when: 'before', to: { employee: true }, template: 'kcl_early' });
  assert.deepEqual(edit.map(e => [e.field, e.old_value, e.new_value]), [['minutes', '30', '45'], ['template', '', 'kcl_early']]);
  const [off] = await run({ action: 'reminder.active', rule_id: 'RM001', active: false });
  assert.equal(off.action, 'reminder.disable');
  for (const bad of [{ minutes: 0 }, { minutes: 1.5 }, { minutes: 721 }, { when: 'during' }, { to: {} }, { template: 'Bad Name' }]) {
    await assert.rejects(run({ action: 'reminder.save', minutes: 10, when: 'after', to: { employee: true }, ...bad }), BadRequest, JSON.stringify(bad));
  }
  const [md] = await run({ action: 'setting.set', key: 'md_phone', value: '98400 12345' });
  assert.equal(md.new_value, '919840012345', '91 added');
  const [t] = await run({ action: 'setting.set', key: 'template_alert', value: 'kcl_alert_v2' });
  assert.deepEqual([t.old_value, t.new_value, w.calls.at(-1)], ['old_alert', 'kcl_alert_v2', ['update', 'Settings', { value: 'kcl_alert_v2' }]]);
  await assert.rejects(run({ action: 'setting.set', key: 'whatsapp_mode', value: 'live' }), /cannot be changed here/, 'live needs the WhatsApp page');
  await assert.rejects(run({ action: 'reminder.delete', rule_id: 'RM001' }), /Unknown action/);
});

test('meta: plain-word errors, webhook signature, statuses parsed and merged in any order', () => {
  assert.match(explainMetaError(401, { code: 190, message: 'Error validating access token' }), /^The access token is wrong or has expired.*code 190/);
  assert.match(explainMetaError(400, { code: 131030 }), /not on the test recipient list/);
  assert.match(explainMetaError(503, {}), /Meta is having trouble/);
  const body = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { statuses: [
    { id: 'wamid.A', status: 'delivered', timestamp: '1765700000', recipient_id: '919840012345' },
    { id: 'wamid.B', status: 'failed', timestamp: '1765700001', errors: [{ code: 131026, title: 'Message undeliverable' }] }] } }] }] });
  const sig = 'sha256=' + createHmac('sha256', 'appsecret1234567').update(body).digest('hex');
  assert.equal(validSignature(body, sig, 'appsecret1234567'), true);
  assert.equal(validSignature(body + ' ', sig, 'appsecret1234567'), false, 'body changed');
  assert.equal(validSignature(body, sig, ''), false, 'no app secret saved: refuse');
  const u = statusesFrom(JSON.parse(body));
  assert.deepEqual(u.map(x => [x.wamid, x.status]), [['wamid.A', 'delivered'], ['wamid.B', 'failed']]);
  assert.match(u[1].error, /could not deliver/);
  const merged = mergeStatuses(new Map([['wamid.A', 'read']]), [...u, { wamid: 'wamid.C', status: 'sent', at: 'x', error: '', to: '' }]);
  assert.deepEqual(merged.map(x => [x.wamid, x.status]), [['wamid.B', 'failed'], ['wamid.C', 'sent']], 'a late "delivered" never replaces "read"');
});

test('webhook: every request without a valid Meta signature is rejected and reads nothing', () => {
  const secret = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
  const body = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.A', status: 'read', timestamp: '1765700000' }] } }] }] });
  const sign = (raw: string, k = secret) => 'sha256=' + createHmac('sha256', k).update(raw).digest('hex');
  const rejected: [string, string, string | null, string][] = [
    ['no signature header', body, null, secret],
    ['empty header', body, '', secret],
    ['no sha256= prefix', body, sign(body).slice(7), secret],
    ['sha1 instead of sha256', body, 'sha1=' + createHmac('sha1', secret).update(body).digest('hex'), secret],
    ['signed with another app secret', body, sign(body, 'someone-elses-secret-000000000000'), secret],
    ['body changed after signing', body.replace('read', 'failed'), sign(body), secret],
    ['signature cut short', body, sign(body).slice(0, 40), secret],
    ['signature in upper case', body, 'sha256=' + sign(body).slice(7).toUpperCase(), secret],
    ['no app secret saved yet', body, sign(body, ''), ''],
  ];
  for (const [why, raw, header, k] of rejected) assert.deepEqual(webhookUpdates(raw, header, k), { code: 401, updates: [] }, why);
  assert.deepEqual(webhookUpdates('not json', sign('not json'), secret), { code: 400, updates: [] }, 'signed but unreadable');
  const ok = webhookUpdates(body, sign(body), secret);
  assert.equal(ok.code, 200);
  assert.deepEqual(ok.updates.map(u => [u.wamid, u.status]), [['wamid.A', 'read']]);
});

test('send actions: dry run and pause send nothing; live goes to Meta; retry only failed rows; template checks', async () => {
  process.env.WA_ENC_KEY = Buffer.alloc(32, 3).toString('base64');
  const c = { phone_id: '1', waba_id: '2', api_version: 'v21.0', language: 'en', token_enc: seal('x'.repeat(30)), token_hint: '', app_secret_enc: '',
    app_secret_hint: '', verify_token_enc: '', verify_token_hint: '', saved_at: '', tested_at: null, tested_to: null, bot_seen_at: null } as WaConfig;
  const dry = { Settings: [] as Row[] }, live = { Settings: [{ key: 'whatsapp_mode', value: 'live' }] };
  const paused = { Settings: [...live.Settings, { key: 'whatsapp_paused', value: 'yes' }] };
  const real = { ...fakeMeta, send: async () => { throw new Error('dry run must not reach Meta'); } };
  assert.deepEqual(await deliver(dry, c, real, '919840012345', 'checklist_reminder', []), { status: 'dry run', wamid: '' });
  assert.deepEqual(await deliver(paused, c, real, '919840012345', 'checklist_reminder', [], true), { status: 'paused', wamid: '' }, 'pause beats a test');
  const sent = await deliver(live, c, fakeMeta, '919840012345', 'checklist_reminder', ['a', 'b', 'c']);
  assert.equal(sent.status, 'accepted'); assert.match(sent.wamid, /^wamid\./);
  const e = { employee_id: 'E1', name: 'Ravi', phone: '9840012345', deadline: '17:30', form_link: 'https://f' };
  const rows = await sendNow({ ...snap, ...live } as typeof snap, c, fakeMeta, [e, { ...e, employee_id: 'E2', phone: '' }], '2026-12-14 17:00:00');
  assert.deepEqual(rows.map(r => [r.employee_id, r.type, r.delivery_status, r.to, r.params]), [
    ['E1', 'manual_reminder', 'accepted', '919840012345', '["Ravi","17:30","https://f"]'], ['E2', 'manual_reminder', 'no number', '', '["Ravi","17:30","https://f"]']]);
  const msgs = [{ _row: '2', timestamp: 't', employee_id: 'E1', type: 'reminder_30', message: 'm', delivery_status: 'accepted', to: '919840012345',
    template: 'checklist_reminder', params: '["a","b","c"]', wamid: 'wamid.X' }, { _row: '3', delivery_status: 'dry run' }];
  const s2 = { ...snap, ...live, Messages: msgs } as typeof snap;
  await assert.rejects(retry(s2, c, fakeMeta, '2', new Map(), 'now'), /Only a failed message/);
  const again = await retry(s2, c, fakeMeta, '2', new Map([['wamid.X', { wamid: 'wamid.X', status: 'failed', at: '', error: '' }]]), 'now');
  assert.deepEqual([again.type, again.delivery_status, again.to], ['reminder_30', 'accepted', '919840012345'], 'failed by webhook: retried as a new row');
  assert.deepEqual(checkNewTemplate({ name: 'kcl_v2', language: 'en', category: 'UTILITY', body: 'Hi {{1}}, due {{2}} today.', samples: ['Ravi', '17:30'] }).samples, ['Ravi', '17:30']);
  for (const bad of [{ name: 'Bad Name' }, { body: '{{1}} is late' }, { body: 'Hi {{2}} today' }, { body: 'Hi {{1}} and {{1}} ok' }, { samples: ['Ravi'] }]) {
    assert.throws(() => checkNewTemplate({ name: 'kcl_v2', language: 'en', body: 'Hi {{1}}, due {{2}} today.', samples: ['Ravi', '17:30'], ...bad }), JSON.stringify(bad));
  }
  delete process.env.WA_ENC_KEY;
});

// ---------- Needs attention ----------
import { needsAttention } from './attention.ts';

test('needsAttention: per-person problems, grouped checklist/manager problems, recent failed messages', () => {
  const People = [
    { _row: '2', employee_id: 'E1', name: 'A', phone: '', designation: 'Tester', shift_type: 'Rotating', current_shift: '', weekly_off: '', reporting_manager: 'M1', active: 'Y' },
    { _row: '3', employee_id: 'E2', name: 'B', phone: '12345', designation: 'Trainee', shift_type: 'General', current_shift: 'General', weekly_off: 'Sun', reporting_manager: 'GM', active: 'Y' },
    { _row: '4', employee_id: 'E3', name: 'C', phone: '9840012345', designation: 'Trainee', shift_type: 'General', current_shift: 'General', weekly_off: 'Sun', reporting_manager: 'GM', active: 'Y' },
    { _row: '5', employee_id: 'E4', name: 'Off', phone: '', designation: 'Trainee', shift_type: 'General', current_shift: '', weekly_off: '', reporting_manager: '', active: 'N' },
    { _row: '6', employee_id: '', name: 'No id', phone: '', designation: '', shift_type: '', current_shift: '', weekly_off: '', reporting_manager: '', active: 'Y' },
  ];
  const s = {
    People,
    Shifts: [{ shift: 'General', start: '09:00', end: '17:30', deadline: '', working_days: 'Mon-Sat', active: 'Y' }],
    Roles: [{ role_id: 'R001', name: 'Tester' }, { role_id: 'R002', name: 'Empty role' }, { role_id: 'R003', name: 'Old', active: 'N' }] as Row[],
    Checklists: [{ checklist_id: 'CL001', name: 'Tester checks' }], Tasks: [{ task_id: 'T0001', checklist_id: 'CL001', order: '1', task: 'T' }],
    Assignments: [{ checklist_id: 'CL001', role_id: 'R001' }], Forms: [], Holidays: [],
    Managers: [{ title: 'M1', phone: '', gets_summary: 'Y', active: 'Y' }],
    Messages: [
      { timestamp: '2026-12-12 06:10:00', employee_id: 'E3', type: 'followup_10', delivery_status: 'failed: dashboard unreachable' },
      { timestamp: '2026-11-01 06:10:00', employee_id: 'E3', type: 'followup_10', delivery_status: 'failed: old' },
      { timestamp: '2026-12-12 06:00:00', employee_id: 'E3', type: 'reminder_5', delivery_status: 'accepted' }],
  };
  const out = needsAttention({ ...s, Employees: employeesView(s) }, '2026-12-13');
  const lines = out.map(i => `${i.area}|${i.id}|${i.problem}|${i.fix}`);
  assert.deepEqual(lines, [
    'People|row 6|no employee ID|sheet',
    'People|E1|no WhatsApp number|person',
    'People|E1|Rotating, but no current shift|person',
    'People|E1|Rotating, but no weekly off: reminded every working day|person',
    'People|E2|WhatsApp number is not a valid mobile number|person',
    'Roles|E2 E3|designation "Trainee" is not an active role (2): no reminders|roles',
    'Checklists|Empty role|role has no checklist with tasks (0 people): no reminders|checklists',
    'Managers|E2 E3|reporting manager "GM" is not in Managers (2)|managers',
    'Managers|M1|no valid WhatsApp number: no follow-ups or summaries reach them|managers',
    'Messages|E3|2026-12-12 06:10 followup_10: failed: dashboard unreachable|messages',
  ]);
  assert.ok(!lines.some(l => l.includes('E4')), 'inactive people are skipped');
});

// ---------- Roles and many checklists ----------
import { fromDesignations, roleLists } from './checklists.ts';

const MODEL = {
  Roles: [{ role_id: 'R001', name: 'Picker', active: 'Y' }, { role_id: 'R002', name: 'Off role', active: 'N' }, { role_id: 'R003', name: 'Empty', active: 'Y' }],
  Checklists: [{ checklist_id: 'CL001', name: 'Opening', active: 'Y' }, { checklist_id: 'CL002', name: 'Safety', active: 'Y' },
    { checklist_id: 'CL003', name: 'Retired', active: 'N' }, { checklist_id: 'CL004', name: 'No tasks', active: 'Y' }],
  Tasks: [
    { task_id: 'T0001', checklist_id: 'CL001', order: '2', task: 'Second', active: 'Y' },
    { task_id: 'T0002', checklist_id: 'CL001', order: '1', task: 'First', active: 'Y' },
    { task_id: 'T0003', checklist_id: 'CL001', order: '3', task: 'Off', active: 'N' },
    { task_id: 'T0004', checklist_id: 'CL002', order: '1', task: 'Exits', active: 'Y' },
    { task_id: 'T0005', checklist_id: 'CL003', order: '1', task: 'Gone', active: 'Y' },
  ],
  Assignments: [{ checklist_id: 'CL001', role_id: 'R001', active: 'Y' }, { checklist_id: 'CL002', role_id: 'R001', active: '' },
    { checklist_id: 'CL003', role_id: 'R001', active: 'Y' }, { checklist_id: 'CL004', role_id: 'R001', active: 'Y' },
    { checklist_id: 'CL002', role_id: 'R003', active: 'N' }],
};

test('roleLists: sections in checklist order, tasks in order, numbered across the form; off and empty parts left out', () => {
  const l = roleLists(MODEL);
  assert.deepEqual([...l.keys()], ['R001', 'R003'], 'switched-off role has no form');
  const r = l.get('R001')!;
  assert.deepEqual(r.sections.map(x => [x.checklist.name, x.tasks.map(t => `${t.no}. ${t.task} (${t.task_id})`)]),
    [['Opening', ['1. First (T0002)', '2. Second (T0001)']], ['Safety', ['3. Exits (T0004)']]]);
  assert.equal(l.get('R003')!.tasks.length, 0, 'assignment switched off');
});

test('fromDesignations: one role + checklist per designation, IDs continue after existing ones, a rerun adds nothing', () => {
  const legacy: Row[] = [{ designation: 'PPC', task_no: '2', task: 'B' }, { designation: 'PPC', task_no: '1', task: 'A' },
    { designation: 'Stores', task_no: '1', task: 'C', active: 'N' }, { designation: 'ppc ', task_no: '3', task: 'D' }];
  const have = { Roles: [{ role_id: 'R007', name: 'Stores' }], Checklists: [] as Row[], Tasks: [{ task_id: 'T0010' }], Assignments: [] as Row[] };
  const add = fromDesignations(legacy, have);
  assert.deepEqual(add.Roles, [{ role_id: 'R008', name: 'PPC', active: 'Y' }], 'Stores role reused');
  assert.deepEqual(add.Assignments.map(a => `${a.checklist_id}>${a.role_id}`), ['CL001>R008', 'CL002>R007']);
  assert.deepEqual(add.Tasks.map(t => [t.task_id, t.checklist_id, t.order, t.task, t.active]),
    [['T0011', 'CL001', '1', 'A', 'Y'], ['T0012', 'CL001', '2', 'B', 'Y'], ['T0013', 'CL001', '3', 'D', 'Y'], ['T0014', 'CL002', '1', 'C', 'N']]);
  const again = fromDesignations(legacy, { Roles: [...have.Roles, ...add.Roles], Checklists: add.Checklists, Tasks: add.Tasks, Assignments: add.Assignments });
  assert.deepEqual([again.Roles, again.Checklists, again.Tasks, again.Assignments].map(x => x.length), [0, 0, 0, 0]);
});

test('checklist editor: create, rename, copy, tasks, reorder, assign; each change audited; no deletes', async () => {
  const s = { ...snap, ...MODEL, Shifts: [{ shift: 'General' }, { shift: 'C' }] };
  const w = fakeWriter();
  const run = (b: Record<string, unknown>) => applyAction(b, s, owner, w);

  assert.deepEqual(await run({ action: 'role.save', name: '  Night  supervisor ' }), [{ action: 'role.add', target: 'R004', new_value: 'Night supervisor' }]);
  await assert.rejects(run({ action: 'role.save', name: 'picker' }), /already exists/);
  assert.deepEqual(await run({ action: 'role.save', role_id: 'R001', name: 'Picker 2' }),
    [{ action: 'role.rename', target: 'R001', field: 'name', old_value: 'Picker', new_value: 'Picker 2' }]);
  await assert.rejects(run({ action: 'role.save', role_id: 'R001', name: 'Picker' }), /Nothing changed/);
  const [off] = await run({ action: 'role.active', role_id: 'R001', active: false });
  assert.deepEqual([off.action, off.new_value, w.calls.at(-1)], ['role.disable', 'N', ['update', 'Roles', { active: 'N' }]]);

  const [made] = await run({ action: 'checklist.save', name: 'Month-end stock' });
  assert.deepEqual([made.target, w.calls.at(-1)], ['CL005', ['append', 'Checklists', { checklist_id: 'CL005', name: 'Month-end stock', active: 'N' }]],
    'a new checklist starts switched off');
  const [copy] = await run({ action: 'checklist.copy', checklist_id: 'CL001', name: 'Opening (copy)' });
  assert.equal((w.calls.find(c => c[0] === 'append' && (c[2] as Record<string, string>).name === 'Opening (copy)')![2] as Record<string, string>).active, 'N');
  assert.deepEqual([copy.target, copy.new_value], ['CL005', 'Opening (copy) (2 tasks)']);
  const copied = w.calls.find(c => c[0] === 'appendRows')![2] as Record<string, string>[];
  assert.deepEqual(copied.map(t => [t.task_id, t.checklist_id, t.order, t.task]), [['T0006', 'CL005', '1', 'First'], ['T0007', 'CL005', '2', 'Second']]);

  const [add] = await run({ action: 'task.save', checklist_id: 'CL001', task: 'Count cash', frequency: 'weekly', shifts: 'c, general', mandatory: true });
  assert.equal(add.target, 'T0006');
  assert.deepEqual(w.calls.at(-1)![2], { task_id: 'T0006', checklist_id: 'CL001', order: '4', task: 'Count cash', frequency: 'Weekly',
    shifts: 'C, General', mandatory: 'Y', active: 'Y' }, 'after the last order, switched-off tasks included');
  await assert.rejects(run({ action: 'task.save', checklist_id: 'CL001', task: 'x', frequency: 'Hourly' }), /Frequency/);
  await assert.rejects(run({ action: 'task.save', checklist_id: 'CL001', task: 'x', frequency: 'Daily', shifts: 'Z' }), /Shift "Z"/);
  await assert.rejects(run({ action: 'task.save', checklist_id: 'CL001', task: ' ', frequency: 'Daily' }), /Task is required/);
  const edit = await run({ action: 'task.save', task_id: 'T0001', task: 'Second', frequency: 'Daily', shifts: 'All', mandatory: 'Y' });
  assert.deepEqual(edit.map(e => [e.field, e.old_value, e.new_value]), [['frequency', '', 'Daily'], ['shifts', '', 'All'], ['mandatory', '', 'Y']]);

  w.calls.length = 0;
  const [mv] = await run({ action: 'task.move', task_id: 'T0001', dir: 'up' }); // Second moves above First
  assert.deepEqual([mv.old_value, mv.new_value], ['2', '1']);
  assert.deepEqual(w.calls, [['update', 'Tasks', { order: '1' }], ['update', 'Tasks', { order: '2' }]], 'only the two swapped rows');
  await assert.rejects(run({ action: 'task.move', task_id: 'T0002', dir: 'up' }), /top/);

  const [as] = await run({ action: 'assign.set', checklist_id: 'CL001', role_id: 'R003', on: true });
  assert.deepEqual([as.action, as.target, w.calls.at(-1)], ['assign.add', 'CL001 → R003', ['append', 'Assignments', { checklist_id: 'CL001', role_id: 'R003', active: 'Y' }]]);
  const [re] = await run({ action: 'assign.set', checklist_id: 'CL002', role_id: 'R003', on: true }); // switched-off row is reused
  assert.deepEqual([re.old_value, w.calls.at(-1)], ['N', ['update', 'Assignments', { active: 'Y' }]]);
  await assert.rejects(run({ action: 'assign.set', checklist_id: 'CL001', role_id: 'R001', on: true }), /Already assigned/);
  const [rm] = await run({ action: 'assign.set', checklist_id: 'CL001', role_id: 'R001', on: false });
  assert.equal(rm.action, 'assign.remove');

  for (const a of ['role.delete', 'checklist.delete', 'task.delete', 'assign.delete']) await assert.rejects(run({ action: a }), /Unknown action/);
  await assert.rejects(run({ action: 'task.active', task_id: "T0001'; DROP", active: false }), /not valid/);
  const [b] = await run({ action: 'build.now' });
  assert.equal(b.action, 'build.now');
  assert.ok(!w.calls.some(c => c[0] === 'delete'));
});

test('a person gets a role: role_id checked against Roles, designation follows the role name; managers get no setup tabs', async () => {
  const s = { ...snap, ...MODEL };
  const w = fakeWriter();
  await applyAction({ action: 'employee.save', isNew: true, employee: { ...emp, role_id: 'R001', current_shift: '' } }, s, owner, w);
  const row = w.calls[0][2] as Record<string, string>;
  assert.deepEqual([row.role_id, row.designation], ['R001', 'Picker']);
  await assert.rejects(applyAction({ action: 'employee.save', isNew: true, employee: { ...emp, employee_id: 'E10', role_id: 'R999', current_shift: '' } }, s, owner, w), /Role R999 not found/);
  const m = scopeFor(s, { email: 'm', role: 'manager', manager_id: 'M1' });
  assert.deepEqual([m.Roles, m.Checklists, m.Tasks, m.Assignments], [[], [], [], []]);
});

// ---------- Admin Panel: managers, shifts, holidays, bulk edit, record correction ----------
test('managers, shifts, holidays: validated, only changed cells written, keys never renamed, switched off not deleted', async () => {
  const s = { ...snap, Shifts: [{ shift: 'General', start: '09:00', end: '17:30', deadline: '', working_days: 'Mon-Sat', active: 'Y' }, { shift: 'C', start: '22:00', end: '06:00', active: 'Y' }] as Row[],
    Managers: [{ title: 'SCM Head', login_email: '', phone: '919000000001', gets_summary: 'Y', summary_shifts: 'All', active: 'Y' }],
    Holidays: [{ date: '2026-12-25', name: 'Christmas', active: 'Y' }],
    Employees: [{ employee_id: 'E1', active: 'yes', shift: 'C' }] };
  const w = fakeWriter();
  const run = (b: Record<string, unknown>) => applyAction(b, s, owner, w);
  const [m] = await run({ action: 'manager.save', isNew: true, title: 'Stores Head', phone: '98400 12345', gets_summary: true, summary_shifts: ['c', 'General'] });
  assert.deepEqual([m.action, w.calls.at(-1)], ['manager.add', ['append', 'Managers', { title: 'Stores Head', login_email: '', phone: '919840012345',
    gets_summary: 'Y', summary_shifts: 'C, General', active: 'Y' }]]);
  await assert.rejects(run({ action: 'manager.save', isNew: true, title: 'scm head' }), /already exists/);
  const e = await run({ action: 'manager.save', title: 'SCM Head', phone: '919000000001', gets_summary: false, summary_shifts: 'All' });
  assert.deepEqual(e.map(x => [x.field, x.old_value, x.new_value]), [['gets_summary', 'Y', 'N']]);
  for (const bad of [{ phone: '12345' }, { summary_shifts: ['Z'] }, { title: 'Bad<Title>' }, { login_email: 'nope' }]) {
    await assert.rejects(run({ action: 'manager.save', isNew: true, title: 'X Head', ...bad }), BadRequest, JSON.stringify(bad));
  }
  const [off] = await run({ action: 'manager.active', title: 'scm head', active: false });
  assert.deepEqual([off.action, w.calls.at(-1)], ['manager.disable', ['update', 'Managers', { active: 'N' }]]);

  const [sh] = await run({ action: 'shift.save', isNew: true, shift: 'B', start: '14:00', end: '22:00', deadline: '', working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] });
  assert.deepEqual([sh.target, w.calls.at(-1)], ['B', ['append', 'Shifts', { shift: 'B', start: '14:00', end: '22:00', deadline: '', working_days: 'Mon-Sat', active: 'Y' }]]);
  const se = await run({ action: 'shift.save', shift: 'General', start: '9:00', end: '17:30', deadline: '17:45', working_days: 'Mon-Sat' });
  assert.deepEqual(se.map(x => [x.field, x.new_value]), [['deadline', '17:45']], '9:00 tidied to 09:00, so only the deadline changed');
  for (const bad of [{ start: '25:00' }, { end: '9.30' }, { working_days: [] }, { start: '10:00', end: '10:00' }]) {
    await assert.rejects(run({ action: 'shift.save', isNew: true, shift: 'D', start: '06:00', end: '14:00', working_days: ['Mon'], ...bad }), BadRequest, JSON.stringify(bad));
  }
  await assert.rejects(run({ action: 'shift.active', shift: 'C', active: false }), /1 active person is on shift C/, 'never strands people');

  const [h] = await run({ action: 'holiday.save', isNew: true, date: '2027-01-14', name: 'Pongal' });
  assert.deepEqual(w.calls.at(-1), ['append', 'Holidays', { date: '2027-01-14', name: 'Pongal', active: 'Y' }]);
  assert.equal(h.action, 'holiday.add');
  await assert.rejects(run({ action: 'holiday.save', isNew: true, date: '2026-12-25', name: 'Again' }), /already a holiday/);
  await assert.rejects(run({ action: 'holiday.save', isNew: true, date: '2027-02-30', name: 'No such day' }), /real date/);
  const [ho] = await run({ action: 'holiday.active', date: '2026-12-25', active: false });
  assert.equal(ho.action, 'holiday.disable');
  for (const a of ['manager.delete', 'shift.delete', 'holiday.delete']) await assert.rejects(run({ action: a }), /Unknown action/);
});

test('switched-off holidays are working days again', () => {
  const v = employeesView({ People: [{ employee_id: 'E1', name: 'A', shift_type: 'General', active: 'Y' }],
    Shifts: [{ shift: 'General', start: '09:00', end: '17:30', working_days: 'All', active: 'Y' }], Roles: [], Checklists: [], Tasks: [], Assignments: [], Forms: [],
    Holidays: [{ date: '2026-12-25', name: 'X', active: 'Y' }, { date: '2026-12-26', name: 'Y', active: 'N' }] });
  assert.deepEqual([worksOn(v[0], '2026-12-25'), worksOn(v[0], '2026-12-26')], [false, true]);
});

test('bulk edit: the same checks as the person form, every row checked before any write, one write, audited per field', async () => {
  const s = { ...snap, ...MODEL, Shifts: [{ shift: 'A' }, { shift: 'B' }],
    People: [{ employee_id: 'E1', name: 'A', designation: 'Picker', role_id: 'R001', shift_type: 'Rotating', current_shift: 'A', active: 'Y' },
      { employee_id: 'E2', name: 'B', designation: 'Picker', role_id: 'R001', shift_type: 'Rotating', current_shift: 'B', active: 'Y' }] };
  const w = fakeWriter();
  const log = await applyAction({ action: 'people.bulk', ids: ['E1', 'E2'], set: { current_shift: 'b', weekly_off: 'tue' } }, s, owner, w);
  assert.deepEqual(log.map(l => [l.target, l.field, l.new_value]), [['E1', 'current_shift', 'B'], ['E1', 'weekly_off', 'Tue'], ['E2', 'weekly_off', 'Tue']]);
  assert.deepEqual(w.calls, [['update', 'People', { current_shift: 'B', weekly_off: 'Tue' }], ['update', 'People', { weekly_off: 'Tue' }]]);
  w.calls.length = 0;
  await assert.rejects(applyAction({ action: 'people.bulk', ids: ['E1', 'E2'], set: { current_shift: 'Z' } }, s, owner, w), /Current shift/);
  await assert.rejects(applyAction({ action: 'people.bulk', ids: ['E1', 'E9'], set: { weekly_off: 'Mon' } }, s, owner, w), /E9 not found/);
  await assert.rejects(applyAction({ action: 'people.bulk', ids: ['E1'], set: { name: 'Hacked' } }, s, owner, w), /Bulk edit can set/);
  assert.equal(w.calls.length, 0, 'a bad row stops the whole edit before any write');
  const [r] = await applyAction({ action: 'people.bulk', ids: ['E1'], set: { role_id: 'R003' } }, s, owner, w);
  assert.deepEqual([r.field, w.calls.at(-1)], ['role_id', ['update', 'People', { role_id: 'R003', designation: 'Empty' }]]);
});

test('record correction: needs a reason, keeps old values in the audit log, marked so the bot never overwrites it', async () => {
  const s = { ...snap, Submissions: [{ _row: '7', employee_id: 'E1', date: '2026-12-12', status: 'Not submitted', tasks_done: '0', tasks_total: '5', source: 'system' }] };
  const w = fakeWriter();
  const log = await applyAction({ action: 'submission.correct', row: '7', status: 'late', tasks_done: 4, reason: 'Paper sheet handed in at 18:10' }, s, owner, w);
  assert.deepEqual(log.map(l => [l.action, l.target, l.field, l.old_value, l.new_value, l.reason]), [
    ['record.correct', 'E1 2026-12-12', 'status', 'Not submitted', 'Late', 'Paper sheet handed in at 18:10'],
    ['record.correct', 'E1 2026-12-12', 'tasks_done', '0', '4', 'Paper sheet handed in at 18:10'],
    ['record.correct', 'E1 2026-12-12', 'source', 'system', 'corrected', 'Paper sheet handed in at 18:10']]);
  for (const bad of [{ reason: '' }, { reason: 'ok' }, { tasks_done: 6 }, { tasks_done: -1 }, { tasks_done: 1.5 }, { status: 'Excused' }, { row: '99' }]) {
    await assert.rejects(applyAction({ action: 'submission.correct', row: '7', status: 'Late', tasks_done: 4, reason: 'A real reason', ...bad }, s, owner, w), BadRequest, JSON.stringify(bad));
  }
});

import { checkTarget, LIVE_SHEET_ID } from './sheets.ts';
test('the live sheet is refused unless ALLOW_LIVE_SHEET=yes; the copy and others are fine', () => {
  assert.throws(() => checkTarget(LIVE_SHEET_ID, undefined), /LIVE sheet/);
  assert.throws(() => checkTarget(LIVE_SHEET_ID, 'true'), /LIVE sheet/, 'only the exact word yes');
  assert.doesNotThrow(() => checkTarget(LIVE_SHEET_ID, 'yes'));
  assert.doesNotThrow(() => checkTarget('1WgMvALsMn_NYgIoPupEu5p_tRYI5dEa-J8wjLtRq5Uc', undefined));
});

import { renameInList } from './setupAdmin.ts';
test('rename a shift or a manager title: everyone linked follows, the key is written last, history untouched', async () => {
  assert.equal(renameInList('A, b, C', 'B', 'Evening'), 'A, Evening, C');
  assert.equal(renameInList('All', 'B', 'Evening'), 'All');
  assert.equal(renameInList('A, C', 'B', 'Evening'), 'A, C');
  const s = { ...snap, ...MODEL,
    Shifts: [{ _row: '2', shift: 'General' }, { _row: '3', shift: 'B' }, { _row: '4', shift: 'C' }],
    People: [{ _row: '2', employee_id: 'E1', current_shift: 'b', reporting_manager: 'SCM Head' }, { _row: '3', employee_id: 'E2', current_shift: 'C', reporting_manager: 'scm head' },
      { _row: '4', employee_id: 'E3', current_shift: 'B', reporting_manager: 'GM' }],
    Tasks: [{ _row: '2', task_id: 'T1', shifts: 'B, C' }, { _row: '3', task_id: 'T2', shifts: 'All' }],
    Managers: [{ _row: '2', title: 'SCM Head', summary_shifts: 'B' }, { _row: '3', title: 'GM', summary_shifts: 'All' }],
    Users: [{ _row: '2', email: 'm@k.in', role: 'manager', manager_id: 'SCM Head' }],
    Submissions: [{ _row: '2', employee_id: 'E1', shift: 'B', date: '2026-12-01' }] };
  const w = fakeWriter();
  const log = await applyAction({ action: 'shift.rename', shift: 'B', to: 'Evening' }, s, owner, w);
  assert.deepEqual(w.calls, [['update', 'People', { current_shift: 'Evening' }], ['update', 'People', { current_shift: 'Evening' }],
    ['update', 'Tasks', { shifts: 'Evening, C' }], ['update', 'Managers', { summary_shifts: 'Evening' }], ['update', 'Shifts', { shift: 'Evening' }]],
    'people, tasks, managers, then the shift itself; Submissions history is left as it was');
  assert.equal(log[0].reason, '2 people, 1 tasks, 1 managers updated');
  await assert.rejects(applyAction({ action: 'shift.rename', shift: 'General', to: 'Day' }, s, owner, w), /General cannot be renamed/);
  await assert.rejects(applyAction({ action: 'shift.rename', shift: 'B', to: 'c' }, s, owner, w), /already exists/);
  w.calls.length = 0;
  const m = await applyAction({ action: 'manager.rename', title: 'scm head', to: 'Supply Chain Head' }, s, owner, w);
  assert.deepEqual(w.calls, [['update', 'People', { reporting_manager: 'Supply Chain Head' }], ['update', 'People', { reporting_manager: 'Supply Chain Head' }],
    ['update', 'Users', { manager_id: 'Supply Chain Head' }], ['update', 'Managers', { title: 'Supply Chain Head' }]]);
  assert.deepEqual([m[0].old_value, m[0].new_value, m[0].reason], ['SCM Head', 'Supply Chain Head', '2 people and 1 logins updated']);
  await assert.rejects(applyAction({ action: 'manager.rename', title: 'GM', to: 'Bad<Title>' }, s, owner, w), /not valid/);
});

import { cellValue } from './sheets.ts';
test('writes send numbers and dates as numbers, not text: Tasks order 23 is 23, never \'23', () => {
  assert.equal(cellValue('Tasks', 'order', '23'), 23);
  assert.equal(cellValue('Reminders', 'minutes', '-10'), -10);
  assert.equal(cellValue('Users', 'failed_logins', '0'), 0);
  assert.equal(cellValue('Submissions', 'tasks_done', '5'), 5);
  assert.equal(cellValue('Responses', 'tasks_total', '22'), 22);
  assert.equal(cellValue('Holidays', 'date', '2026-12-25'), 46381); // Sheets serial for 25 Dec 2026
  assert.equal(normDate(46381), '2026-12-25', 'reads back as the same date');
  // Text stays text: IDs, phones, times, task text, and anything that is not a clean number/date.
  for (const [tab, col, v] of [['People', 'employee_id', '70159'], ['People', 'phone', '919800000001'], ['Shifts', 'start', '09:00'],
    ['Tasks', 'task', '23'], ['Tasks', 'order', ''], ['Tasks', 'order', '2a'], ['Submissions', 'date', '2026-12-25'], ['Holidays', 'date', '25/12/2026']] as const) {
    assert.equal(cellValue(tab, col, v), v, `${tab}.${col} ${v}`);
  }
});

import { pastedTasks } from './checklists.ts';
test('one-screen checklist: pasted tasks (Daily, all shifts, mandatory), ticked roles, published on; checklist row written last', async () => {
  assert.deepEqual(pastedTasks('1. Open shutter\n\n  2)  Count   cash \n- Lock safe\n• Sign book\r\n'), ['Open shutter', 'Count cash', 'Lock safe', 'Sign book']);
  const s = { ...snap, ...MODEL };
  const w = fakeWriter();
  const run = (b: Record<string, unknown>) => applyAction(b, s, owner, w);
  const [log] = await run({ action: 'checklist.create', name: 'Night close', tasks: '1. Lock gate\n2. Lights off', role_ids: ['R001', 'R003', 'R001'] });
  assert.equal(log.action, 'checklist.create');
  assert.equal(log.new_value, 'Night close: 2 tasks (T0006–T0007), roles R001, R003');
  assert.deepEqual(w.calls.map(c => [c[0], c[1]]), [['appendRows', 'Tasks'], ['appendRows', 'Assignments'], ['append', 'Checklists']]);
  assert.deepEqual((w.calls[0][2] as Record<string, string>[]).map(t => [t.task_id, t.checklist_id, t.order, t.task, t.frequency, t.shifts, t.mandatory, t.active]),
    [['T0006', 'CL005', '1', 'Lock gate', 'Daily', 'All', 'Y', 'Y'], ['T0007', 'CL005', '2', 'Lights off', 'Daily', 'All', 'Y', 'Y']]);
  assert.deepEqual(w.calls[1][2], [{ checklist_id: 'CL005', role_id: 'R001', active: 'Y' }, { checklist_id: 'CL005', role_id: 'R003', active: 'Y' }]);
  assert.deepEqual(w.calls[2][2], { checklist_id: 'CL005', name: 'Night close', active: 'Y' }, 'published: switched on');

  w.calls.length = 0;
  await assert.rejects(run({ action: 'checklist.create', name: 'opening', tasks: 'x', role_ids: ['R001'] }), /already exists/);
  await assert.rejects(run({ action: 'checklist.create', name: 'New', tasks: ' \n ', role_ids: ['R001'] }), /at least one task/);
  await assert.rejects(run({ action: 'checklist.create', name: 'New', tasks: 'x', role_ids: [] }), /at least one role/);
  await assert.rejects(run({ action: 'checklist.create', name: 'New', tasks: 'x', role_ids: ['R002'] }), /switched off/);
  await assert.rejects(run({ action: 'checklist.create', name: 'New', tasks: 'x', role_ids: ['R999'] }), /not found/);
  await assert.rejects(run({ action: 'checklist.create', name: 'New', tasks: 'x'.repeat(301), role_ids: ['R001'] }), /Task 1 is too long/);
  assert.equal(w.calls.length, 0, 'a refused checklist writes nothing');

  // a new role typed on the same screen
  const logs = await run({ action: 'checklist.create', name: 'Gate log', tasks: 'Sign in trucks', role_ids: [], new_role: ' Security  guard ' });
  assert.deepEqual(logs.map(l => [l.action, l.target]), [['role.add', 'R004'], ['checklist.create', 'CL005']]);
  assert.deepEqual(w.calls.map(c => [c[0], c[1]]), [['appendRows', 'Tasks'], ['append', 'Roles'], ['appendRows', 'Assignments'], ['append', 'Checklists']]);
  assert.deepEqual(w.calls[1][2], { role_id: 'R004', name: 'Security guard', active: 'Y' });
  assert.deepEqual(w.calls[2][2], [{ checklist_id: 'CL005', role_id: 'R004', active: 'Y' }]);
  w.calls.length = 0;
  await assert.rejects(run({ action: 'checklist.create', name: 'X', tasks: 'x', new_role: 'picker' }), /role called "picker" already exists/);
  await assert.rejects(run({ action: 'checklist.create', name: 'X', tasks: 'x', role_ids: [], new_role: ' ' }), /or type a new one/);
  assert.equal(w.calls.length, 0);
});

test('dashboard matches the bot: a shift-only task gives each shift its own form, task count and link', () => {
  const s = {
    People: [{ employee_id: 'A1', shift_type: 'Rotating', current_shift: 'A', role_id: 'R001', active: 'Y' },
      { employee_id: 'B1', shift_type: 'Rotating', current_shift: 'B', role_id: 'R001', active: 'Y' }],
    Shifts: [{ shift: 'A', deadline: '14:00' }, { shift: 'B', deadline: '22:00' }],
    Roles: [{ role_id: 'R001', name: 'Picker', active: 'Y' }], Checklists: [{ checklist_id: 'CL001', name: 'Open', active: 'Y' }],
    Assignments: [{ checklist_id: 'CL001', role_id: 'R001', active: 'Y' }],
    Tasks: [{ task_id: 'T1', checklist_id: 'CL001', order: '1', task: 'General', shifts: 'All', active: 'Y' },
      { task_id: 'T2', checklist_id: 'CL001', order: '2', task: 'Only B', shifts: 'B', active: 'Y' }],
    Forms: [{ role_id: 'R001', shift: 'A', prefill_url: 'https://a?e={employee_id}' }, { role_id: 'R001', shift: 'B', prefill_url: 'https://b?e={employee_id}' }],
    Holidays: [],
  };
  const [a, b] = employeesView(s);
  assert.deepEqual([a.tasks_total, a.form_link, b.tasks_total, b.form_link], ['1', 'https://a?e=A1', '2', 'https://b?e=B1']);
  // only general tasks: one form, found by role alone (rows from before shift forms have no shift)
  const one = employeesView({ ...s, Tasks: [s.Tasks[0]], Forms: [{ role_id: 'R001', prefill_url: 'https://one?e={employee_id}' }] });
  assert.deepEqual(one.map(e => e.form_link), ['https://one?e=A1', 'https://one?e=B1']);
});

import { plainDbError, setupSteps, type SetupInput } from './waSetup.ts';
test('WhatsApp setup: nine numbered steps, each done or not, saying what to do; database errors in plain words', () => {
  const fresh: SetupInput = { db_problem: plainDbError(404, 'PGRST205'), enc_key_ok: false, bot_secret_set: false, site_url: 'http://localhost:3200',
    delivery_updates: 0, configured: false, phone_id: '', waba_id: '', tested_at: '', saved_at: '', app_secret_hint: '', verify_token_hint: '',
    bot_seen_at: '', live: false, demo: false, templates: null };
  const s = setupSteps(fresh, Date.parse('2026-12-14T10:00:00Z'));
  assert.deepEqual(s.map(x => `${x.n}. ${x.title}`), ['1. Database tables', '2. Token and IDs', '3. Connection test', '4. Templates approved',
    '5. Site deployed', '6. Webhook', '7. Script connected', '8. Timers', '9. Dry run off']);
  assert.ok(s.every(x => !x.done && x.todo));
  assert.match(s[0].todo, /Run supabase\/whatsapp\.sql once in Supabase → SQL editor/);
  assert.doesNotMatch(s[0].todo, /PGRST|HTTP 404/, 'no raw error');
  assert.match(s[1].todo, /WA_ENC_KEY/);
  assert.match(s[4].todo, /localhost:3200.*https:\/\//);
  assert.match(s[6].todo, /no BOT_SECRET/);

  const now = Date.parse('2026-12-14T10:00:00Z');
  const ready: SetupInput = { ...fresh, db_problem: '', enc_key_ok: true, bot_secret_set: true, site_url: 'https://kcl-checklist.netlify.app', delivery_updates: 3,
    configured: true, phone_id: '1', waba_id: '2', saved_at: '2026-12-14T08:00:00Z', tested_at: '2026-12-14T08:05:00Z', app_secret_hint: '…abcd',
    verify_token_hint: '…wxyz', bot_seen_at: '2026-12-14T09:30:00Z', live: true,
    templates: [{ kind: 'reminder', name: 'checklist_reminder', status: 'APPROVED' }] };
  assert.ok(setupSteps(ready, now).every(x => x.done && !x.todo));
  const t = setupSteps({ ...ready, templates: [{ kind: 'reminder', name: 'checklist_reminder', status: 'PENDING' }, { kind: 'alert', name: 'my_alert', status: '' }] }, now);
  assert.equal(t[3].todo, 'Not approved yet: reminder (checklist_reminder: pending), alert (my_alert: not at Meta). Pick or submit them on Templates.');
  const stale = setupSteps({ ...ready, bot_seen_at: '2026-12-14T07:00:00Z' }, now);
  assert.deepEqual([stale[6].done, stale[7].done], [true, false], 'connected once, but its hourly timer stopped');
  assert.match(stale[7].todo, /Run setup\(\) again/);
  assert.equal(setupSteps({ ...ready, tested_at: '2026-12-14T07:00:00Z' }, now)[2].done, false, 'a test from before the last save does not count');

  assert.match(plainDbError('config'), /SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(plainDbError(401), /refused the site’s key/);
  assert.match(plainDbError(400, 'PGRST204'), /older version.*run supabase\/whatsapp\.sql again/i);
  assert.match(plainDbError('network'), /pauses after a week/);
});
