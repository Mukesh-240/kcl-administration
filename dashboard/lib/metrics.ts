// Pure functions over sheet rows. Shared by the API (role scoping) and the pages (stats). No I/O.
import { worksOn } from './people.ts';
import type { Row, Snapshot, User } from './schema.ts';
import { addDays, shiftOf } from './time.ts';

export const key = (v: unknown) => String(v ?? '').trim().toLowerCase();
export const isActive = (v: string) => ['yes', 'y', 'true', '1', 'active'].includes(key(v));
/** Active and set up for the bot (checklist and shift time; see employeesView). Rows without `tracked` count as tracked. */
const tracked = (e: Row) => isActive(e.active) && key(e.tracked) !== 'no';
const num = (v: string) => (Number.isFinite(Number(v)) && v !== '' ? Number(v) : 0);

// The bot writes "On time" | "Late" | "Not submitted". Case/spacing is normalised; anything else is shown as written.
export const ON_TIME = 'On time', LATE = 'Late', NOT_SUBMITTED = 'Not submitted', PENDING = 'Pending';
const STATUS: Record<string, string> = {
  'on time': ON_TIME, on_time: ON_TIME, late: LATE, 'not submitted': NOT_SUBMITTED, not_submitted: NOT_SUBMITTED, pending: PENDING,
};
export const normStatus = (s: string) => STATUS[key(s)] ?? String(s ?? '').trim();

/**
 * Rows a user may see. Managers get only people whose reporting_manager equals their manager_id, and no
 * Users, Audit log, Managers (phone numbers), Feedback or Review. Setup tabs without personal data are shared.
 */
export function scopeFor(snap: Snapshot, user: User): Snapshot {
  if (user.role !== 'manager') return snap;
  const mine = key(user.manager_id);
  const Employees = mine ? snap.Employees.filter(e => key(e.manager_id) === mine) : [];
  const ids = new Set(Employees.map(e => key(e.employee_id)));
  const has = (r: Row) => ids.has(key(r.employee_id));
  return {
    Employees,
    People: snap.People.filter(has),
    Submissions: snap.Submissions.filter(has),
    Messages: snap.Messages.filter(has),
    Responses: snap.Responses.filter(has),
    OtherWork: snap.OtherWork.filter(has),
    Roles: [], Checklists: [], Tasks: [], Assignments: [], // setup data: owner and MD only
    Shifts: snap.Shifts, Holidays: snap.Holidays, Reminders: snap.Reminders, Forms: snap.Forms,
    Settings: snap.Settings,
    Managers: [], Feedback: [], Review: [], Users: [], 'Audit log': [],
  };
}

export type DayCounts = {
  date: string; onTime: number; late: number; notSubmitted: number; pending: number; other: number;
  tasksDone: number; tasksTotal: number; pct: number | null;
};

const dayOf = (r: Row) => (r.date ?? '').slice(0, 10);

/**
 * The shift an employee should act on at `now` ("yyyy-MM-dd HH:mm[:ss]" IST): the one running now, or the one
 * that ended without a Submissions row yet (bot will mark it), or else the next one. Dated by shift START.
 * left = minutes to its end (null when the deadline is missing: then it is just today).
 */
export function openShift(e: Row, subs: Row[], now: string): { date: string; left: number | null } {
  const s = shiftOf(e.deadline ?? '', now, e.start ?? '');
  if (!s) return { date: now.slice(0, 10), left: null };
  const has = subs.some(r => key(r.employee_id) === key(e.employee_id) && dayOf(r) === s.date);
  // A shift that has ended is done with once it has a row, or if that day was off: then the next one is open.
  return s.left < 0 && (has || !worksOn(e, s.date)) ? { date: addDays(s.date, 1), left: s.left + 1440 } : { date: s.date, left: s.left };
}

/**
 * Counts for one shift date. `pending`: tracked employees working that day whose open shift (see openShift) is this date.
 * Completion % = tasks done / tasks total over that day's Submissions rows (null when there are none).
 */
export function dayCounts(date: string, employees: Row[], subs: Row[], now: string): DayCounts {
  const rows = subs.filter(r => dayOf(r) === date);
  const c: DayCounts = { date, onTime: 0, late: 0, notSubmitted: 0, pending: 0, other: 0, tasksDone: 0, tasksTotal: 0, pct: null };
  for (const r of rows) {
    const s = normStatus(r.status);
    if (s === ON_TIME) c.onTime++;
    else if (s === LATE) c.late++;
    else if (s === NOT_SUBMITTED) c.notSubmitted++;
    else if (s === PENDING) c.pending++;
    else c.other++;
    c.tasksDone += num(r.tasks_done);
    c.tasksTotal += num(r.tasks_total);
  }
  c.pending += employees.filter(e => tracked(e) && worksOn(e, date) && openShift(e, subs, now).date === date
    && !rows.some(r => key(r.employee_id) === key(e.employee_id))).length;
  c.pct = c.tasksTotal ? Math.round((c.tasksDone / c.tasksTotal) * 100) : null;
  return c;
}

export function trend(employees: Row[], subs: Row[], now: string, days = 30): DayCounts[] {
  return Array.from({ length: days }, (_, i) => dayCounts(addDays(now.slice(0, 10), i - days + 1), employees, subs, now));
}

export type Upcoming = { employee: Row; date: string; deadline: string; minutesLeft: number | null };

/** Tracked employees whose open shift (on a working day) has no submission yet, soonest end first (negative = ended, not yet marked). */
export function upcoming(employees: Row[], subs: Row[], now: string): Upcoming[] {
  return employees
    .filter(tracked)
    .map(e => ({ e, o: openShift(e, subs, now) }))
    .filter(({ e, o }) => worksOn(e, o.date) && !subs.some(r => key(r.employee_id) === key(e.employee_id) && dayOf(r) === o.date))
    .map(({ e, o }) => ({ employee: e, date: o.date, deadline: e.deadline ?? '', minutesLeft: o.left }))
    .sort((a, b) => (a.minutesLeft ?? 1e9) - (b.minutesLeft ?? 1e9));
}

export type LogRow = {
  date: string; employee_id: string; name: string; shift: string; status: string;
  tasks_done: string; tasks_total: string; submitted_at: string; source: string; reason: string;
};

/**
 * Submissions in [from, to] (shift dates) joined with employee name and the form reason.
 * Reason = latest Responses row (written by the bot) with the same employee and shift date.
 * Each employee's open shift with no row yet is added as "Pending" (if its date is in range).
 */
export function dailyLog(snap: Pick<Snapshot, 'Employees' | 'Submissions' | 'Responses'>, from: string, to: string, now: string): LogRow[] {
  const emp = new Map(snap.Employees.map(e => [key(e.employee_id), e]));
  const reasons = new Map<string, string>();
  [...snap.Responses]
    .sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''))
    .forEach(r => reasons.set(`${key(r.employee_id)}|${(r.shift_date ?? '').slice(0, 10)}`, r.reason ?? ''));

  const rows: LogRow[] = snap.Submissions
    .filter(r => dayOf(r) >= from && dayOf(r) <= to)
    .map(r => ({
      date: dayOf(r), employee_id: r.employee_id, name: emp.get(key(r.employee_id))?.name ?? '',
      shift: r.shift, status: normStatus(r.status), tasks_done: r.tasks_done, tasks_total: r.tasks_total,
      submitted_at: r.submitted_at, source: r.source, reason: reasons.get(`${key(r.employee_id)}|${dayOf(r)}`) ?? '',
    }));

  for (const u of upcoming(snap.Employees, snap.Submissions, now)) {
    if (u.date < from || u.date > to) continue;
    const e = u.employee;
    rows.push({ date: u.date, employee_id: e.employee_id, name: e.name, shift: e.shift, status: PENDING,
      tasks_done: '', tasks_total: e.tasks_total, submitted_at: '', source: '', reason: '' });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

export const setting = (snap: Pick<Snapshot, 'Settings'>, k: string) =>
  snap.Settings.find(s => key(s.key) === key(k))?.value ?? '';

export type Rank = {
  employee: Row; days: number; onTime: number; late: number; notSubmitted: number;
  score: number; pct: number | null;
};

/**
 * Leaderboard over [from, to]: score = (on time x 100 + late x 50) / scored days, 0-100.
 * Ties break on task completion %, then name. Only active employees with at least one
 * Submissions row in the range are ranked, so nobody is ranked on missing data.
 */
export function rankings(employees: Row[], subs: Row[], from: string, to: string): Rank[] {
  const by = new Map<string, Row[]>();
  for (const r of subs) {
    const d = dayOf(r);
    if (d < from || d > to) continue;
    by.set(key(r.employee_id), [...(by.get(key(r.employee_id)) ?? []), r]);
  }
  return employees
    .filter(e => isActive(e.active) && by.has(key(e.employee_id)))
    .map(e => {
      const rows = by.get(key(e.employee_id))!;
      const n = (s: string) => rows.filter(r => normStatus(r.status) === s).length;
      const onTime = n(ON_TIME), late = n(LATE), notSubmitted = n(NOT_SUBMITTED);
      const days = onTime + late + notSubmitted;
      const done = rows.reduce((s, r) => s + num(r.tasks_done), 0), total = rows.reduce((s, r) => s + num(r.tasks_total), 0);
      return { employee: e, days, onTime, late, notSubmitted,
        score: days ? Math.round(((onTime * 100 + late * 50) / days) * 10) / 10 : 0,
        pct: total ? Math.round((done / total) * 100) : null };
    })
    .filter(r => r.days > 0)
    .sort((a, b) => b.score - a.score || (b.pct ?? -1) - (a.pct ?? -1) || (a.employee.name ?? '').localeCompare(b.employee.name ?? ''));
}

/** Top and bottom N without overlap (with fewer than 2N people, bottom gets what is left). */
export function topBottom<T>(ranked: T[], n = 3): { top: T[]; bottom: T[] } {
  const top = ranked.slice(0, n);
  return { top, bottom: ranked.slice(Math.max(n, ranked.length - n)).reverse() };
}

export type FeedbackStats = { avg: number | null; rated: number; byDay: { date: string; avg: number | null; n: number }[]; dist: number[] };

/** Ratings over the last `days` days ending today: average, per-day average (null = no ratings that day), counts for 1..5. */
export function feedbackStats(rows: Row[], today: string, days = 30): FeedbackStats {
  const from = addDays(today, 1 - days);
  const rated = rows
    .map(r => ({ date: (r.date ?? '').slice(0, 10), v: Number(r.rating) }))
    .filter(r => r.date >= from && r.date <= today && Number.isInteger(r.v) && r.v >= 1 && r.v <= 5);
  const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  const byDay = Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i), vs = rated.filter(r => r.date === date).map(r => r.v);
    return { date, avg: mean(vs), n: vs.length };
  });
  return { avg: mean(rated.map(r => r.v)), rated: rated.length, byDay, dist: [1, 2, 3, 4, 5].map(k => rated.filter(r => r.v === k).length) };
}

/**
 * Employee_Feedback form rows -> OtherWork (one row per non-empty line of "Other work") and
 * Feedback (one row when Rating or Suggestion is filled). A submission with every optional answer empty adds nothing.
 */
export function feedbackViews(employeeFeedback: Row[]): Pick<Snapshot, 'OtherWork' | 'Feedback'> {
  const OtherWork: Row[] = [], Feedback: Row[] = [];
  for (const r of employeeFeedback) {
    const base = { timestamp: r.Timestamp ?? '', employee_id: (r['Employee ID'] ?? '').trim(), date: (r.Timestamp ?? '').slice(0, 10) };
    for (const line of String(r['Other work'] ?? '').split(/\r?\n/)) {
      const work = line.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/, '').trim(); // drop "-", "1." bullets, keep "5 boxes"
      if (work) OtherWork.push({ ...base, work });
    }
    const rating = /^[1-5]$/.test(String(r.Rating ?? '').trim()) ? String(r.Rating).trim() : '';
    const suggestion = String(r.Suggestion ?? '').trim();
    if (rating || suggestion) Feedback.push({ ...base, rating, suggestion });
  }
  return { OtherWork, Feedback };
}
