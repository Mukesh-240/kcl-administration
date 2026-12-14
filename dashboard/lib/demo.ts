// DEMO_MODE=true: dummy data generated in memory, relative to today (IST). Nothing touches Google.
import { feedbackViews } from './metrics.ts';
import { employeesView, worksOn } from './people.ts';
import { TAB_NAMES, type Row, type Snapshot, type TabName } from './schema.ts';
import { addDays, nowIST, toMinutes, todayIST } from './time.ts';

function rng(seed: number) { // mulberry32: same data on every restart
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Same test set as apps-script/Setup.gs seedTestData(): E001-E003 under M01, E004-E006 under M02.
const NAMES = ['Test Arun (dummy)', 'Test Priya (dummy)', 'Test Ravi (dummy)', 'Test Divya (dummy)', 'Test Karthik (dummy)', 'Test Meena (dummy)'];
// KCL's shifts: General 09:00-17:30, A 06-14, B 14-22, C 22-06 (blank deadline = shift end), Monday to Saturday.
const SHIFT_ROWS = [['General', '09:00', '17:30'], ['A', '06:00', '14:00'], ['B', '14:00', '22:00'], ['C', '22:00', '06:00']]
  .map(([shift, start, end]) => ({ shift, start, end, deadline: '', working_days: 'Mon-Sat', active: 'Y' }));
const PEOPLE = [['A', 'M01'], ['B', 'M01'], ['C', 'M01'], ['A', 'M02'], ['B', 'M02'], ['C', 'M02']];
const DESIGNATIONS = ['Test Incharge (dummy)', 'Test Helper (dummy)', 'Test Operator (dummy)']; // roles with 5, 5 and 7 tasks
export const DEMO_DAYS = 14;
let wamids = 0;
/** A message the bot sent while live: Meta's message ID kept, so the demo send log shows delivery statuses. */
const sent = (timestamp: string, e: Row, type: string, message: string, template: string, params: string[]): Row =>
  ({ timestamp, employee_id: e.employee_id, type, message, delivery_status: 'accepted', to: e.phone, template,
    params: JSON.stringify(params), wamid: `wamid.DEMO-${++wamids}` });

/** Delivery statuses for the demo's messages, as Meta's webhook would have sent them: mostly read, a few failed. */
export function demoStatuses(messages: Row[]): { wamid: string; status: string; at: string; error: string }[] {
  return messages.filter(m => m.wamid).map((m, i) => {
    const status = i % 23 === 7 ? 'failed' : i % 5 === 0 ? 'delivered' : i % 11 === 3 ? 'sent' : 'read';
    return { wamid: m.wamid, status, at: m.timestamp, error: status === 'failed'
      ? 'WhatsApp could not deliver: the number may not be on WhatsApp, or the person has not accepted the latest terms. (Meta says: Message undeliverable; code 131026)' : '' };
  });
}
const REASONS = ['Stock not delivered', 'Machine under repair', 'Short staffed', 'Customer rush', 'Power cut'];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const OTHER_WORK = ['Helped at the billing counter', 'Stock count in store room', 'Trained a new joiner', 'Fixed the printer jam',
  'Customer call follow-ups', 'Cleaned the cold storage', 'Updated the price tags', 'Collected cheque from a client'];
const SUGGESTIONS = ['We need a second barcode scanner.', 'Checklist could be shorter on Sundays.', 'Please fix the AC in the back office.',
  'Reminder at 30 minutes is enough.', 'Add a task for end-of-day cash count.', 'More chairs at the front desk.'];

export function makeDemo(now = new Date()): Snapshot {
  const r = rng(42);
  wamids = 0; // same IDs on every build, like the rest of the demo
  const today = todayIST(now);
  const nowMin = toMinutes(nowIST(now).slice(11, 16)) ?? 0;
  const s = Object.fromEntries([...TAB_NAMES, 'Employees', 'OtherWork', 'Feedback', 'Review'].map(t => [t, [] as Row[]])) as Snapshot;
  const employeeFeedback: Row[] = []; // shaped like the Employee_Feedback form tab
  const opt = rng(7); // separate stream so optional answers don't shift the main dummy data

  s.Shifts = SHIFT_ROWS;
  // One checklist per role (4, 5 and 6 tasks), plus a shared 1-task "Safety walk" on the first and last role.
  const role = (d: number) => `R00${d + 1}`, list = (d: number) => `CL00${d + 1}`;
  DESIGNATIONS.forEach((name, d) => {
    s.Roles.push({ role_id: role(d), name, active: 'Y' });
    s.Checklists.push({ checklist_id: list(d), name: `${name.replace(' (dummy)', '')} checks (dummy)`, active: 'Y' });
    s.Assignments.push({ checklist_id: list(d), role_id: role(d), active: 'Y' });
    for (let n = 1; n <= 4 + d; n++) s.Tasks.push({ task_id: `T0${d + 1}0${n}`, checklist_id: list(d), order: String(n),
      task: `Task ${n} (dummy)`, frequency: n === 4 ? 'Weekly' : 'Daily', shifts: 'All', mandatory: n === 1 ? 'Y' : 'N', active: 'Y' });
    s.Forms.push({ role_id: role(d), role: name, form_id: `demo-form-${d + 1}`, fill_url: 'https://forms.gle/demo',
      prefill_url: 'https://forms.gle/demo?entry.1={employee_id}' });
  });
  s.Checklists.push({ checklist_id: 'CL004', name: 'Safety walk (dummy)', active: 'Y' });
  s.Tasks.push({ task_id: 'T0401', checklist_id: 'CL004', order: '1', task: 'Fire exits clear (dummy)', frequency: 'Per shift',
    shifts: 'All', mandatory: 'Y', active: 'Y' });
  s.Assignments.push({ checklist_id: 'CL004', role_id: 'R001', active: 'Y' }, { checklist_id: 'CL004', role_id: 'R003', active: 'Y' });
  s.Managers = ['M01', 'M02'].map(title => ({ title, login_email: '', phone: '', gets_summary: 'Y', summary_shifts: 'All', active: 'Y' }));
  NAMES.forEach((name, i) => {
    const [shift, manager] = PEOPLE[i];
    s.People.push({
      employee_id: `E${String(i + 1).padStart(3, '0')}`, name, phone: `91980000000${i + 1}`, designation: DESIGNATIONS[i % 3], role_id: role(i % 3),
      department: 'Test (dummy)', shift_type: 'Rotating', current_shift: shift, weekly_off: '', night_eligible: 'Y',
      reporting_manager: manager, active: 'Y',
    });
  });
  s.Employees = employeesView(s);

  for (let d = DEMO_DAYS - 1; d >= 0; d--) {
    const date = addDays(today, -d);
    for (const e of s.Employees) {
      if (e.active !== 'yes' || e.tracked !== 'yes' || !worksOn(e, date)) continue;
      // Minutes from midnight of the shift date (the day the shift STARTS); a C shift ends at 1800 = next day 06:00.
      const s0 = toMinutes(e.start)!, dl = toMinutes(e.deadline)!;
      const end = s0 + ((dl - s0 + 1440) % 1440 || 1440);
      const nowRel = nowMin + d * 1440;
      const st = (m: number) => `${addDays(date, Math.floor(m / 1440))} ${hhmm(m % 1440)}`;
      const total = Number(e.tasks_total);
      const x = r();
      const status = x < 0.65 ? 'On time' : x < 0.85 ? 'Late' : 'Not submitted';
      const at = status === 'Late' ? end + 5 + Math.floor(r() * 50) : end - 5 - Math.floor(r() * 90);
      const pending = (end > nowRel || at > nowRel) && status !== 'Not submitted';
      // Bot: reminders at -30/-15/-5 min until the person submits, then one follow-up after the deadline.
      for (const m of [30, 15, 5]) {
        const t = end - m;
        if ((status !== 'Not submitted' && !pending && at <= t) || t > nowRel) break;
        s.Messages.push(sent(`${st(t)}:00`, e, `reminder_${m}`, `Hi ${e.name}, please submit today's checklist by ${e.deadline}.`,
          'checklist_reminder', [e.name, e.deadline, e.form_link]));
      }
      if (pending) continue;
      if (status === 'Not submitted') {
        if (end + 10 > nowRel) continue; // shift not over (or follow-up not due yet): never mark early
        s.Submissions.push({ employee_id: e.employee_id, date, shift: e.shift, tasks_done: '0', tasks_total: e.tasks_total,
          submitted_at: '', source: 'system', status });
        s.Messages.push(sent(`${st(end + 10)}:00`, e, 'followup', `${e.name}, your checklist is missing. Please submit now.`,
          'checklist_followup', [e.name, e.deadline, e.form_link]));
        continue;
      }
      const done = r() < 0.7 ? total : total - 1 - Math.floor(r() * 2);
      const stamp = `${st(at)}:${String(Math.floor(r() * 60)).padStart(2, '0')}`;
      s.Submissions.push({ employee_id: e.employee_id, date, shift: e.shift, tasks_done: String(done), tasks_total: e.tasks_total,
        submitted_at: stamp, source: 'form', status });
      s.Responses.push({ timestamp: stamp, employee_id: e.employee_id, designation: e.designation, shift_date: date,
        tasks_done: String(done), tasks_total: e.tasks_total,
        tasks_missed: Array.from({ length: total - done }, (_, k) => String(done + k + 1)).join(', '),
        reason: done < total ? REASONS[Math.floor(r() * REASONS.length)] : '', form: e.designation });
      // Optional feedback form: about half send one; some of those leave every optional answer empty.
      if (opt() < 0.5) {
        const nWork = opt() < 0.4 ? 0 : 1 + Math.floor(opt() * 3);
        const start = Math.floor(opt() * OTHER_WORK.length); // consecutive picks, so one submission never repeats an item
        const work = Array.from({ length: nWork }, (_, k) => OTHER_WORK[(start + k) % OTHER_WORK.length]).join('\n');
        const rating = opt() < 0.5 ? String(Math.min(5, Math.max(1, Math.round(3.9 + (opt() - 0.5) * 3)))) : '';
        const suggestion = opt() < 0.3 ? SUGGESTIONS[Math.floor(opt() * SUGGESTIONS.length)] : '';
        employeeFeedback.push({ Timestamp: stamp, 'Employee ID': e.employee_id, 'Other work': work, Rating: rating, Suggestion: suggestion });
      }
    }
  }

  Object.assign(s, feedbackViews(employeeFeedback));
  s.Review = [
    { Timestamp: `${addDays(today, -3)} 18:20:00`, Name: 'Test Owner (dummy)', Role: 'Owner', Rating: '4', 'What works': 'Seeing late staff at a glance',
      'What to change': 'Bigger numbers on phone', 'Missing feature': 'Weekly email summary' },
    { Timestamp: `${addDays(today, -1)} 11:05:00`, Name: 'Test Manager (dummy)', Role: 'Manager', Rating: '5', 'What works': 'Excel export',
      'What to change': '', 'Missing feature': '' },
  ];
  s.Users = [
    { email: 'owner@kcl.test', role: 'owner', manager_id: '', failed_logins: '0', locked_until: '' },
    { email: 'md@kcl.test', role: 'md', manager_id: '', failed_logins: '0', locked_until: '' },
    { email: 'manager@kcl.test', role: 'manager', manager_id: 'M01', failed_logins: '0', locked_until: '' },
  ];
  s.Settings = [{ key: 'form_open', value: 'yes' }, { key: 'md_phone', value: '919100000099' }];
  // Future holidays only, so the generated history is unchanged; one switched off to show it in the Admin Panel.
  s.Holidays = [{ date: addDays(today, 20), name: 'Company day (dummy)', active: 'Y' }, { date: addDays(today, 45), name: 'Old holiday (dummy)', active: 'N' }];
  // The Admin Panel's reminder rules (Structure.gs defaults, plus one MD alert that is switched off).
  s.Reminders = [['RM001', '30', 'Before deadline', 'Employee', 'Y'], ['RM002', '15', 'Before deadline', 'Employee', 'Y'],
    ['RM003', '5', 'Before deadline', 'Employee', 'Y'], ['RM004', '10', 'After deadline', 'Employee + Manager', 'Y'],
    ['RM005', '60', 'After deadline', 'MD', 'N']].map(([rule_id, minutes, when, send_to, active]) => ({ rule_id, minutes, when, send_to, active, template: '' }));
  s.Managers = s.Managers.map((m, i) => ({ ...m, phone: `91900000000${i + 1}` }));
  for (const t of Object.keys(s) as (keyof Snapshot)[]) s[t] = s[t].map((row, i) => ({ ...row, _row: String(i + 2) }));
  return s;
}

// ponytail: in-memory, per server process; restarts reset demo edits. That is the point of a demo.
const g = globalThis as unknown as { __kclDemo?: Snapshot };
const db = () => (g.__kclDemo ??= makeDemo());
const renumber = (rows: Row[]) => rows.map((row, i) => ({ ...row, _row: String(i + 2) }));

export const demoStore = {
  async readAll(): Promise<Snapshot> { return { ...db(), Employees: employeesView(db()) }; }, // like the sheet: view rebuilt on read
  async appendRow(tab: TabName, obj: Record<string, string>) {
    g.__kclDemo = { ...db(), [tab]: renumber([...db()[tab], obj]) };
  },
  async appendRows(tab: TabName, objs: Record<string, string>[]) {
    g.__kclDemo = { ...db(), [tab]: renumber([...db()[tab], ...objs]) };
  },
  async updateWhere(tab: TabName, where: (r: Row) => boolean, patch: Record<string, string>) {
    await demoStore.updateMany(tab, [{ where, patch }]);
  },
  async updateMany(tab: TabName, edits: { where: (r: Row) => boolean; patch: Record<string, string> }[]) {
    const rows = db()[tab];
    const at = edits.map(e => rows.findIndex(e.where)); // all checked before any change, like the sheet
    if (at.some(i => i < 0)) throw new Error(`Row not found in ${tab}`);
    g.__kclDemo = { ...db(), [tab]: rows.map((r, i) => at.reduce((acc, j, n) => (j === i ? { ...acc, ...edits[n].patch } : acc), r)) };
  },
};
