// KCL checklist bot. Lives in the sheet's bound Apps Script project next to Structure.gs, whose helpers it uses
// (rows_, keyOf, yes, roleLists_, roleFor_, DAYS, buildIfChanged). Run setup() once. WhatsApp mode: Settings.whatsapp_mode, set by the
// owner's panel only after a test message Meta accepted; anything but "live" is dry run. Live messages go through the
// dashboard (Script Properties BOT_URL = https://<site>/api/bot/send, BOT_SECRET = Netlify's BOT_SECRET); the Meta token
// never lives here. If the dashboard can't be reached the owner gets an email (at most every 6 hours).
// People come from People + Shifts + Roles/Checklists/Tasks/Assignments + Forms + Holidays; same rules as employeesView()
// in lib/people.ts.
const TZ = 'Asia/Kolkata';
// Used only for a shift with no start time: then it is taken as 8 h ending at the deadline.
const SHIFT_MINUTES = 480;
const SUMMARY_AFTER = 5; // manager summary: minutes after the shift's last follow-up
const ALERT_EVERY_MS = 6 * 3600 * 1000;
const MAX_RUNS = 15; // one-off reminder runs booked per hour (Apps Script allows 20 triggers in all)

function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(TZ);
  if (!ss.getSheetByName('Messages')) {
    ss.insertSheet('Messages').appendRow(['timestamp', 'employee_id', 'type', 'message', 'delivery_status']);
  }
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onSubmit').forSpreadsheet(ss).onFormSubmit().create();
  ScriptApp.newTrigger('plan').timeBased().everyHours(1).create();
  // Forms and person tabs follow panel edits within 5 minutes. ponytail: ~1-2 s a run when nothing changed, about
  // 10 min/day of the 90 min/day free trigger time; make it 10 or 15 minutes if quota ever gets tight.
  ScriptApp.newTrigger('quickBuild').timeBased().everyMinutes(5).create();
  plan();
}

/**
 * Every 5 minutes. Reminder rules changed in the Admin Panel -> plan() again now (it books the reminder runs), instead of
 * at the next hourly run. Then rebuild forms and person tabs if checklists changed. With no change it writes nothing.
 */
function quickBuild() {
  try { // due times plan() could not book a trigger for: run them now (at most 5 minutes late)
    const p = PropertiesService.getScriptProperties(), left = JSON.parse(p.getProperty('OVERFLOW_AT') || '[]'), now = Date.now();
    if (left.some(t => t <= now)) { p.setProperty('OVERFLOW_AT', JSON.stringify(left.filter(t => t > now))); runDue(); }
  } catch (err) { console.error('Overflow run failed: ' + err); }
  try {
    const p = PropertiesService.getScriptProperties(), h = hash_(rows_('Reminders'));
    if (p.getProperty('REMINDERS_HASH') !== h) { p.setProperty('REMINDERS_HASH', h); plan(); }
  } catch (err) { console.error('Re-plan failed: ' + err); }
  try { buildIfChanged(); } catch (err) { console.error('Rebuild failed: ' + err); }
}

// Scores the moment a form is submitted.
function onSubmit() { withLock(scoreResponses); }

// Hourly: sync the form switch and book one-off runs for reminder and deadline times; then rebuild forms and tabs if
// People, Checklists, Shifts or Holidays changed (outside the lock: a rebuild can take minutes).
function plan() {
  withLock(() => {
    ScriptApp.getProjectTriggers()
      .filter(t => t.getHandlerFunction() === 'runDue')
      .forEach(t => ScriptApp.deleteTrigger(t));
    if (!syncForm()) return;
    const now = new Date();
    const mins = toMin(fmt(now, 'HH:mm'));
    const times = new Set(), rules = reminderRules_(), wait = summaryWait_(rules);
    readEmployees().filter(e => e.tracked).forEach(e => {
      const d = toMin(e.deadline); // d + 1: mark Not submitted; d + wait + 1: manager summary
      [...rules.map(r => d + r.offset + 1), d + 1, d + wait + 1].forEach(t => times.add((t + 1440) % 1440));
    });
    // Only the next hour or so (wrapping past midnight). At most 15 one-off runs, which keeps us under the 20-trigger
    // limit; due times past the 15th are saved and run by quickBuild() within 5 minutes of falling due: late, never dropped.
    const waits = [...times].map(t => (t - mins + 1440) % 1440).filter(w => w > 0 && w <= 65).sort((x, y) => x - y);
    waits.slice(0, MAX_RUNS).forEach(w => ScriptApp.newTrigger('runDue').timeBased().after(w * 60000).create());
    PropertiesService.getScriptProperties().setProperty('OVERFLOW_AT', JSON.stringify(waits.slice(MAX_RUNS).map(w => now.getTime() + w * 60000)));
    sendReminders(); // catches anything a late run missed
    sendSummaries();
  });
  if (PropertiesService.getScriptProperties().getProperty('BOT_URL')) { // tells the panel the send path works
    const r = server_({ ping: true });
    if (r.unreachable) alertOwner_(r.status);
  }
  try { buildIfChanged(); } catch (err) { console.error('Rebuild failed: ' + err); }
}

function runDue() {
  withLock(() => {
    if (!syncForm()) return;
    scoreResponses();
    sendReminders();
    sendSummaries();
  });
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { fn(); } finally { lock.releaseLock(); }
}

// Settings tab: form_open = yes/no. Missing tab or key means open. Applies to every role's form.
function syncForm() {
  const settings = SpreadsheetApp.getActive().getSheetByName('Settings');
  const row = settings && settings.getDataRange().getDisplayValues().find(r => r[0] === 'form_open');
  const open = !row || !['no', 'false', 'off'].includes(row[1].trim().toLowerCase());
  rows_('Forms').forEach(f => {
    try { if (f.form_id) FormApp.openById(f.form_id).setAcceptingResponses(open); }
    catch (err) { console.error('Form ' + (f.role || f.designation) + ': ' + err); } // deleted by hand: Structure rebuilds it
  });
  return open;
}

// ---------- rules ----------
/**
 * Each form writes to its own hidden tab: Timestamp, Employee ID, one column per checklist question, Reason.
 * list = the tasks as numbered on THAT form (its role, and its shift when the role has one form per shift).
 */
function formTabs_() {
  const sheets = SpreadsheetApp.getActive().getSheets(), lists = roleLists_();
  return rows_('Forms').filter(f => f.form_id).map(f => ({ role: f.role || f.designation,
    list: f.role_id && lists[f.role_id] ? shiftList_(lists[f.role_id], f.shift || '') : null,
    sheet: sheets.filter(s => (s.getFormUrl() || '').indexOf(f.form_id) >= 0)[0] })).filter(x => x.sheet);
}

/** Weekly and Monthly tasks are due once in their period (Mon-Sun week, calendar month); the rest every working day. */
const PERIOD_FREQ = { weekly: 'week', monthly: 'month' };
function periodOf_(freq, date) {
  const kind = PERIOD_FREQ[keyOf(freq)];
  if (kind === 'month') return { kind: kind, first: date.slice(0, 8) + '01', last: date.slice(0, 8) + String(daysIn_(date.slice(0, 7))).padStart(2, '0') };
  if (kind === 'week') {
    const dow = (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
    return { kind: kind, first: addDays(date, -dow), last: addDays(date, 6 - dow) };
  }
  return null;
}
/** True when `date` is the person's last working day in [date, last]. */
function lastWorkday_(e, date, last) {
  for (let d = addDays(date, 1); d <= last; d = addDays(d, 1)) if (worksOn(e, d)) return false;
  return true;
}

/**
 * Which of the person's tasks count for this shift date. Every-day tasks always count. A Weekly/Monthly task counts
 * when ticked today, or (never ticked earlier in its period) on the person's last working day of the period, as missed.
 * earlier: task IDs this person ticked on earlier dates, by date ('yyyy-MM-dd' -> [task_id]).
 */
function dueTasks_(e, date, ticked, earlier) {
  return e.tasks.filter(t => {
    const p = periodOf_(t.frequency, date);
    if (!p || ticked.indexOf(t.task_id) >= 0) return true;
    const doneBefore = Object.keys(earlier).some(d => d >= p.first && d < date && earlier[d].indexOf(t.task_id) >= 0);
    return !doneBefore && lastWorkday_(e, date, p.last);
  });
}

function scoreResponses() {
  const employees = byId(readEmployees());
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName('Submissions');
  const responses = ss.getSheetByName('Responses');
  const subs = sheet.getDataRange().getValues().map(r => r.map(cellText));
  const earlier = {}; // employee_id -> shift date -> task IDs ticked (Weekly/Monthly need it)
  rows_('Responses').forEach(r => {
    const ids = String(r.tasks_ticked || '').split(/,\s*/).filter(String);
    ((earlier[r.employee_id] = earlier[r.employee_id] || {})[String(r.shift_date).slice(0, 10)] = ids);
  });

  const feedback = []; // optional answers, saved after scoring
  formTabs_().forEach(({ role, list, sheet: tab }) => {
    const [head, ...data] = tab.getDataRange().getValues();
    const col = t => head.map(h => String(h).trim()).indexOf(t);
    const ID = col('Employee ID'), REASON = col('Reason');
    // Every other column is a checklist question (renamed or retired questions included: their numbers still count),
    // except the optional extra work and feedback, which never count in the score.
    const boxes = head.map((_, j) => j).filter(j => j > 0 && j !== ID && j !== REASON && !isOptionalCol_(String(head[j]).trim()));
    data.slice(-200).forEach(r => { // recent only, so runs stay fast
      const stamp = r[0], reason = REASON >= 0 ? r[REASON] : '', tasks = boxes.map(j => r[j]).filter(String).join(', ');
      const e = employees[String(r[ID]).trim()];
      const when = new Date(stamp);
      if (!stamp || isNaN(when)) return;
      const optional = optionalAnswers_(head, r);
      if (optional) feedback.push(Object.assign(optional, { when: when, id: String(r[ID]).trim(), e: e,
        date: e && e.deadline ? shiftOf(e.deadline, fmt(when, 'yyyy-MM-dd HH:mm'), e.start).date : fmt(when, 'yyyy-MM-dd') }));
      if (!e || !e.tracked) return;
      const at = fmt(when, 'yyyy-MM-dd HH:mm');
      const shift = shiftOf(e.deadline, at, e.start); // dated by the day the shift STARTED
      const i = subs.findIndex(s => s[0] === e.employee_id && s[1] === shift.date);
      if (i >= 0 && subs[i][6] !== 'system') return; // already scored

      // Forms joins ticked choices with ", " and task texts contain commas too, so count the "N. " prefixes
      // Structure.gs puts on every choice (numbered 1..n across the role's form). ponytail: a task text containing
      // ", 7. " would be miscounted. Missed tasks are recorded by permanent task_id, so later edits never shift them.
      const nos = (String(tasks).match(/(?:^|,\s*)\d+\.\s/g) || []).map(s => String(parseInt(s.replace(/^,\s*/, ''), 10)));
      // Numbers are read on the form that was filled (it may be another shift's, after a roster change), then
      // turned into permanent task IDs. Only the tasks due for this person on this date are counted.
      const ticked = (list ? list.tasks : e.tasks).filter(t => nos.indexOf(String(t.no)) >= 0).map(t => t.task_id);
      const mine = earlier[e.employee_id] || (earlier[e.employee_id] = {});
      const due = dueTasks_(e, shift.date, ticked, mine);
      const done = due.filter(t => ticked.indexOf(t.task_id) >= 0).length;
      const missed = due.filter(t => ticked.indexOf(t.task_id) < 0).map(t => t.task_id).join(', ');
      mine[shift.date] = ticked;
      // On time up to the deadline; after that Late until the employee's next shift starts.
      const row = [e.employee_id, shift.date, e.shift, done, due.length, at.slice(11), 'form',
        shift.left >= 0 ? 'On time' : 'Late'];
      if (i >= 0) {
        sheet.getRange(i + 1, 1, 1, row.length).setValues([row]);
        subs[i] = row.map(String);
      } else {
        sheet.appendRow(row);
        subs.push(row.map(String));
      }
      responses.appendRow([at, e.employee_id, e.role, shift.date, done, due.length, missed, String(reason || ''), role, ticked.join(', ')]);
      markTab_(ss, e, shift.date, ticked, due);
    });
  });
  // Scoring is saved by now: a feedback problem is logged and never undoes or stops it.
  try { saveFeedback_(ss, feedback); } catch (err) { console.error('Employee_Feedback not saved: ' + err.message); }
}

/** A response's extra work (non-blank answers, in order), rating and suggestion; null when none was filled. */
function optionalAnswers_(head, r) {
  const at = t => { const j = head.findIndex(h => String(h).trim() === t); return j < 0 ? '' : String(r[j] === null || r[j] === undefined ? '' : r[j]).trim(); };
  const work = [];
  for (let n = 1; n <= EXTRA_MAX; n++) if (at(extraTitle_(n))) work.push(at(extraTitle_(n)));
  const rating = at(RATE_Q), suggestion = at(SUGGEST_Q);
  return work.length || rating || suggestion ? { work: work, rating: rating, suggestion: suggestion } : null;
}

/**
 * One Employee_Feedback row per submission with something optional filled (extra work joined by new lines), and the
 * count + note on the person tab's Extra work row. A submission already there (same Employee ID and timestamp) is
 * skipped, so reruns add nothing. Where: feedbackTab_ (the live sheet's KCL Feedback sheet, or a copy's own tab).
 */
function saveFeedback_(ss, list) {
  if (!list.length) return;
  const sh = feedbackTab_(ss);
  const [head, ...rows] = sh.getDataRange().getValues().map(x => x.map(v => (v instanceof Date ? fmt(v, 'yyyy-MM-dd HH:mm:ss') : String(v).trim())));
  const col = t => head.indexOf(t), key = (id, at) => id + '|' + at;
  const have = new Set(rows.map(x => key(x[col('Employee ID')], x[col('Timestamp')])));
  list.forEach(f => {
    const k = key(f.id, fmt(f.when, 'yyyy-MM-dd HH:mm:ss'));
    if (have.has(k)) return;
    have.add(k);
    const vals = { 'Timestamp': f.when, 'Employee ID': f.id, 'Other work': f.work.join('\n'), 'Rating': f.rating, 'Suggestion': f.suggestion };
    sh.appendRow(head.map(h => (h in vals ? vals[h] : '')));
    if (f.work.length && f.e) markExtra_(ss, f.e, f.date, f.work);
  });
}

/** The person tab's top block for that month, or null (no tab yet, or the block is another month's). */
function monthBlock_(ss, e, date) {
  const sh = (e.tab && ss.getSheetByName(e.tab)) || ss.getSheetByName(tabName_(e));
  if (!sh || sh.getLastRow() < 3) return null;
  const top = sh.getRange(1, 1, Math.min(sh.getLastRow(), 200), 2).getDisplayValues();
  return top[0][0] === 'Month ' + date.slice(0, 7) ? { sh: sh, top: top, col: DAY0 + Number(date.slice(8, 10)) - 1 } : null;
}

/** Extra work row, that day: count += items, the items added to the cell's note. */
function markExtra_(ss, e, date, work) {
  const b = monthBlock_(ss, e, date);
  if (!b) return;
  let r = 2;
  while (r < b.top.length && b.top[r][1] !== '' && b.top[r][1] !== EXTRA_ROW) r++;
  if (r >= b.top.length || b.top[r][1] !== EXTRA_ROW) return; // a block from before the row: the next build adds it
  const cell = b.sh.getRange(r + 1, b.col);
  const note = cell.getNote();
  cell.setValue((Number(cell.getValue()) || 0) + work.length);
  cell.setNote((note ? note + '\n' : '') + work.join('\n'));
}

/**
 * The person's printable tab (Structure.gs personTab_), that day's column of the newest block: ✓ ticked, ✗ due and
 * not ticked, blank not due (a Weekly/Monthly task already done this period). Rows are matched by task text.
 * ponytail: skipped when the top block is another month (next build makes the new month's block, unmarked).
 */
function markTab_(ss, e, date, ticked, due) {
  const b = monthBlock_(ss, e, date);
  if (!b) return;
  const idOf = {}, dueIds = due.map(t => t.task_id);
  e.tasks.forEach(t => { idOf[t.task] = t.task_id; });
  const marks = [];
  for (let r = 2; r < b.top.length && b.top[r][1] !== '' && b.top[r][1] !== EXTRA_ROW; r++) {
    const id = idOf[b.top[r][1]];
    marks.push([ticked.indexOf(id) >= 0 ? '✓' : dueIds.indexOf(id) >= 0 ? '✗' : '']);
  }
  if (marks.length) b.sh.getRange(3, b.col, marks.length, 1).setValues(marks);
}

/**
 * Reminders tab -> stages, sorted by minutes from the deadline (negative = before). A missing tab means Structure's
 * defaults; a tab with no active rows means no reminders. Unreadable rows are skipped and logged.
 * send_to: Employee, Manager and/or MD joined by "+" (or commas). template: blank = Settings template_reminder/followup.
 * Same rules as parseRules() in the dashboard's lib/reminders.ts; keep the two in step.
 */
function reminderRules_() {
  const cols = TABS.Reminders.cols;
  const rows = SpreadsheetApp.getActive().getSheetByName('Reminders') ? rows_('Reminders')
    : TABS.Reminders.defaults.map(d => Object.fromEntries(cols.map((c, i) => [c, d[i]])));
  return rows.filter(r => yes(r.active) && (r.minutes || r.when)).map(r => {
    const m = Number(r.minutes), when = keyOf(r.when), template = String(r.template || '').trim();
    const parts = String(r.send_to || '').split(/[+,&/]/).map(keyOf).filter(Boolean);
    const ok = parts.length && parts.every(p => ['employee', 'manager', 'md'].indexOf(p) >= 0);
    if (!Number.isInteger(m) || m < 1 || m > 720 || !['before deadline', 'after deadline'].includes(when) || !ok ||
      (template && !/^[a-z0-9_]{1,512}$/.test(template))) {
      console.error('Reminders: skipped ' + JSON.stringify(r));
      return null;
    }
    const after = when === 'after deadline';
    return { rule_id: String(r.rule_id || ''), offset: after ? m : -m, type: (after ? 'followup_' : 'reminder_') + m, kind: after ? 'followup' : 'reminder',
      template: template || templateFor_(after ? 'followup' : 'reminder'),
      employee: parts.indexOf('employee') >= 0, manager: parts.indexOf('manager') >= 0, md: parts.indexOf('md') >= 0 };
  }).filter(Boolean).sort((a, b) => a.offset - b.offset);
}

const DEFAULT_TEMPLATES = { reminder: 'checklist_reminder', followup: 'checklist_followup', alert: 'checklist_manager_alert',
  summary: 'checklist_shift_summary' };
const setting_ = k => ((rows_('Settings').filter(r => keyOf(r.key) === k)[0] || {}).value || '').trim();
/** The template the owner chose for a message type in the Admin Panel (Settings template_<kind>), else the default. */
function templateFor_(kind) { return setting_('template_' + kind) || DEFAULT_TEMPLATES[kind]; }

function sendReminders(now) {
  const at = fmt(now || new Date(), 'yyyy-MM-dd HH:mm');
  const ss = SpreadsheetApp.getActive();
  const submissions = ss.getSheetByName('Submissions');
  const subs = submissions.getDataRange().getValues().map(r => r.map(cellText));
  const marked = new Set(subs.map(r => r[0] + '|' + r[1]));
  const submitted = new Set(subs.filter(r => r[6] !== 'system').map(r => r[0] + '|' + r[1])); // Not submitted rows are 'system'
  const messages = ss.getSheetByName('Messages').getDataRange().getValues().map(r => r.map(cellText));
  const RULE = messages.length ? messages[0].indexOf('rule_id') : -1; // by header: older sheets have it further right
  const rules = reminderRules_();
  const managers = Object.fromEntries(rows_('Managers').filter(m => m.title && keyOf(m.active) !== 'n').map(m => [keyOf(m.title), m]));
  const md = { title: 'MD', phone: setting_('md_phone') };

  readEmployees().forEach(e => {
    if (!e.tracked) return;
    const shift = shiftOf(e.deadline, at, e.start);
    if (!worksOn(e, shift.date)) return; // weekly off, non-working day or holiday: no reminder, never "Not submitted"
    const k = e.employee_id + '|' + shift.date;
    if (submitted.has(k)) return; // a submission, even a late one, stops every reminder and follow-up
    // Sent during THIS shift (messages since it started), so a night shift spanning midnight counts once.
    // Already sent this shift: by rule ID (so editing a rule's minutes never repeats it), or by type for rows from before rule IDs.
    const sent = stage => messages.some(r => r[1] === e.employee_id && r[0] >= shift.start && r[4].indexOf('failed') !== 0 &&
      (stage.rule_id && RULE >= 0 && r[RULE] ? r[RULE] === stage.rule_id : [stage.type, stage.type + '_manager', stage.type + '_md'].indexOf(r[2]) >= 0));
    const left = shift.left;
    // The latest stage reached, so a late run never sends two at once. Before stages only before the deadline.
    const stage = rules.filter(r => (r.offset < 0 ? left > 0 && left <= -r.offset : left < 0 && -left >= r.offset)).pop();
    if (stage && !sent(stage)) {
      if (stage.employee) send(e, stage, at);
      if (stage.manager) send(e, stage, at, managers[keyOf(e.manager)] || { title: e.manager, phone: '' }, '_manager');
      if (stage.md) send(e, stage, at, md, '_md');
    }
    if (left < 0 && !marked.has(k)) { // never before the deadline has passed
      submissions.appendRow([e.employee_id, shift.date, e.shift, 0, e.tasks_total, '', 'system', 'Not submitted']);
      marked.add(k);
    }
  });
}

// ---------- WhatsApp ----------
/** The owner's panel switch. Missing or anything but "live" is dry run. */
function isLive_() { return keyOf(setting_('whatsapp_mode')) === 'live'; }
/** The Admin Panel's "Pause all sending". Messages are still logged, as "paused", and are not sent later. */
function isPaused_() { return ['yes', 'y', 'true', 'paused'].indexOf(keyOf(setting_('whatsapp_paused'))) >= 0; }

/** One message for one stage. to: a Managers row (or the MD) for their copy; omitted for the employee's own message. */
function send(e, stage, at, to, suffix) {
  const text = to ? `${e.name} (${e.employee_id}) has not submitted the checklist due at ${e.deadline}.`
    : stage.kind === 'reminder' ? `Hi ${e.name}, please submit your checklist by ${e.deadline}. ${e.form_link}`
      : `Hi ${e.name}, your checklist was due at ${e.deadline}. Please submit it now. ${e.form_link}`;
  const kind = to ? 'alert' : stage.kind, template = to ? templateFor_('alert') : stage.template;
  const params = to ? [e.name, e.employee_id, e.deadline] : [e.name, e.deadline, e.form_link];
  const phone = to ? to.phone : e.phone, r = deliver_(phone, kind, template, params);
  SpreadsheetApp.getActive().getSheetByName('Messages').appendRow([at || fmt(new Date(), 'yyyy-MM-dd HH:mm'), e.employee_id,
    stage.type + (suffix || ''), text, r.status, phone || '', template, JSON.stringify(params), r.wamid || '', stage.rule_id || '']);
}

/**
 * One template message. Paused or dry run never touch the network; live goes through the dashboard, which checks
 * again (mode, pause, template, number) and returns Meta's message ID for delivery tracking.
 */
function deliver_(phone, kind, template, params) {
  if (!phone) return { status: 'no number' };
  if (isPaused_()) return { status: 'paused' };
  if (!isLive_()) return { status: 'dry run' };
  const r = server_({ to: phone, kind: kind, template: template, params: params });
  if (r.unreachable) alertOwner_(r.status);
  return r; // 'failed…' rows are retried by the next run
}

/** POST to the dashboard. unreachable = not set up, bad secret, server error or no answer (the email fallback cases). */
function server_(payload) {
  const p = PropertiesService.getScriptProperties();
  const url = p.getProperty('BOT_URL'), secret = p.getProperty('BOT_SECRET');
  if (!url || !secret) return { status: 'failed: BOT_URL or BOT_SECRET not set', unreachable: true };
  try {
    const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + secret }, payload: JSON.stringify(payload) });
    const code = res.getResponseCode();
    let body = {};
    try { body = JSON.parse(res.getContentText()) || {}; } catch (err) { body = {}; }
    const status = String(body.status || '');
    if (code === 401 || code >= 500 || !status) return { status: 'failed: dashboard answered ' + code, unreachable: true };
    return { status: status, wamid: String(body.wamid || '') };
  } catch (err) {
    return { status: 'failed: dashboard unreachable', unreachable: true };
  }
}

/** Email fallback: the script owner (or Script Property OWNER_EMAIL), at most every 6 hours. No names or numbers. */
function alertOwner_(why) {
  const p = PropertiesService.getScriptProperties();
  const last = Number(p.getProperty('LAST_ALERT_AT') || 0);
  if (Date.now() - last < ALERT_EVERY_MS) return;
  const to = p.getProperty('OWNER_EMAIL') || Session.getEffectiveUser().getEmail();
  try {
    MailApp.sendEmail(to, 'KCL bot cannot reach the dashboard',
      'The checklist bot could not send through the dashboard: ' + why + '.\n\n' +
      'WhatsApp messages are logged as failed in the Messages tab and are retried on the next run.\n' +
      'Check that the dashboard is up and that BOT_URL and BOT_SECRET in the script\'s Script Properties match Netlify.\n' +
      'You will get at most one of these emails every 6 hours.');
    p.setProperty('LAST_ALERT_AT', String(Date.now()));
  } catch (err) {
    console.error('Alert email failed: ' + err);
  }
}

// ---------- manager summary ----------
// Meta refuses a filled template body over 1,024 characters: two lists of 380 leave room for the template's own text.
const SUMMARY_NAMES_MAX = 380;
/** "A (1), B (2)" whole, or as many whole names as fit then "and N more", within SUMMARY_NAMES_MAX. Empty = "none". */
function nameList_(parts) {
  if (!parts.length) return 'none';
  // ponytail: O(n²) joins; a manager's team is tens of people
  for (let k = parts.length; k >= 0; k--) {
    const shown = parts.slice(0, k).join(', '), rest = parts.length - k;
    const s = rest ? (shown ? shown + ' ' : '') + 'and ' + rest + ' more' : shown;
    if (s.length <= SUMMARY_NAMES_MAX) return s;
  }
}
const summaryWait_ = rules => Math.max(0, ...rules.filter(r => r.offset > 0).map(r => r.offset)) + SUMMARY_AFTER;

/** "All", blank, or a list like "A, B" / "General; C". */
function coversShift_(list, shift) {
  const want = keyOf(list);
  return !want || want === 'all' || want === 'all shifts' || want.split(/[,;/]+/).map(x => x.trim()).indexOf(keyOf(shift)) >= 0;
}

/**
 * After each shift's last follow-up (+SUMMARY_AFTER), one message per manager who gets summaries for that shift,
 * about their own people (reporting_manager = the manager's title) who work that day: who submitted, who did not.
 */
function sendSummaries(now) {
  const at = fmt(now || new Date(), 'yyyy-MM-dd HH:mm');
  const wait = summaryWait_(reminderRules_());
  const ss = SpreadsheetApp.getActive();
  const status = Object.fromEntries(ss.getSheetByName('Submissions').getDataRange().getValues().map(r => r.map(cellText))
    .map(r => [r[0] + '|' + r[1], r[7]]));
  const msgSheet = ss.getSheetByName('Messages');
  const messages = msgSheet.getDataRange().getValues().map(r => r.map(cellText));
  const managers = rows_('Managers').filter(m => m.title && keyOf(m.active) !== 'n' && yes(m.gets_summary));
  const byShift = {};
  readEmployees().filter(e => e.tracked).forEach(e => (byShift[e.shift] = byShift[e.shift] || []).push(e));

  Object.keys(byShift).forEach(shiftName => {
    const first = byShift[shiftName][0];
    const shift = shiftOf(first.deadline, at, first.start);
    if (-shift.left < wait) return; // not yet; the window ends when the next shift starts
    managers.filter(m => coversShift_(m.summary_shifts, shiftName)).forEach(m => {
      const team = byShift[shiftName].filter(e => keyOf(e.manager) === keyOf(m.title) && worksOn(e, shift.date));
      const id = 'M:' + m.title, type = 'summary_' + shiftName + '_' + shift.date;
      if (!team.length || messages.some(r => r[1] === id && r[2] === type && r[4].indexOf('failed') !== 0)) return;
      const st = e => status[e.employee_id + '|' + shift.date] || 'Not submitted';
      const done = team.filter(e => st(e) !== 'Not submitted'), missed = team.filter(e => st(e) === 'Not submitted');
      const names = list => nameList_(list.map(e => e.name + ' (' + e.employee_id + (st(e) === 'Late' ? ', late' : '') + ')'));
      const params = [shiftName, shift.date, String(done.length), names(done), String(missed.length), names(missed)];
      const text = `Checklist summary, ${shiftName} shift ${shift.date}. Submitted ${params[2]}: ${params[3]}. Not submitted ${params[4]}: ${params[5]}.`;
      const template = templateFor_('summary'), r = deliver_(m.phone, 'summary', template, params);
      const row = [at, id, type, text, r.status, m.phone || '', template, JSON.stringify(params), r.wamid || '', ''];
      msgSheet.appendRow(row);
      messages.push(row);
    });
  });
}

// ---------- people ----------
/**
 * One object per person. tracked = active, has a checklist and a shift time: only they get reminders and scores.
 * Shift = current_shift for Rotating, else General. Deadline = Shifts deadline, or its end when blank.
 */
function readEmployees() {
  const shifts = Object.fromEntries(rows_('Shifts').filter(s => s.shift && yes(s.active)).map(s => [keyOf(s.shift), s]));
  const lists = roleLists_(), roles = rows_('Roles');
  // A role's form for the person's shift ('|'), or its only form ('' shift). Rows from before shifts have no shift: ''.
  const forms = Object.fromEntries(rows_('Forms').filter(f => f.role_id).map(f => [f.role_id + '|' + keyOf(f.shift), f]));
  const holidays = rows_('Holidays').filter(h => yes(h.active)).map(h => String(h.date).slice(0, 10));
  return rows_('People').filter(p => p.employee_id).map(p => {
    const shift = personShift_(p);
    const s = shifts[keyOf(shift)] || {};
    const role = roleFor_(p, roles), all = role && lists[role.role_id];
    const list = all ? shiftList_(all, formShift_(all, p)) : null; // only tasks for this person's shift
    const form = list && forms[role.role_id + '|' + keyOf(list.shift)];
    const deadline = s.deadline || s.end || '';
    const off = keyOf(p.weekly_off).slice(0, 3);
    const tasks = list ? list.tasks : [];
    return {
      employee_id: p.employee_id, name: p.name, tab: p.tab, phone: p.phone, role: role ? role.name : p.designation, manager: p.reporting_manager,
      shift: shift, start: s.start || '', deadline: deadline,
      // tasks_total: the every-day tasks (what a "Not submitted" day misses); Weekly/Monthly are counted when due.
      tasks: tasks, tasks_total: tasks.filter(t => !periodOf_(t.frequency, '2000-01-03')).length,
      form_link: form && form.prefill_url ? form.prefill_url.replace('{employee_id}', encodeURIComponent(p.employee_id)) : '',
      works: parseDays(s.working_days).filter(d => d.toLowerCase() !== off), holidays: holidays,
      tracked: yes(p.active) && tasks.length > 0 && !!deadline,
    };
  });
}

/** "Mon-Sat", "Monday - Saturday", "Mon, Wed, Fri", "All" or blank -> day abbreviations. Unreadable: every day. */
function parseDays(text) {
  const idx = w => DAYS.findIndex(d => d.toLowerCase() === String(w || '').trim().slice(0, 3).toLowerCase());
  const out = new Set();
  String(text || '').split(/[,;]+/).forEach(part => {
    const [a, b] = part.split(/\s*(?:-|–|—|\bto\b)\s*/i);
    const i = idx(a), j = b === undefined ? i : idx(b);
    if (i < 0 || j < 0) return;
    for (let d = i; ; d = (d + 1) % 7) { out.add(DAYS[d]); if (d === j) break; }
  });
  return out.size ? DAYS.filter(d => out.has(d)) : DAYS.slice();
}
function worksOn(e, date) {
  return e.holidays.indexOf(date) < 0 && e.works.indexOf(DAYS[new Date(date + 'T12:00:00Z').getUTCDay()]) >= 0;
}

// ---------- helpers ----------
function byId(list) { return Object.fromEntries(list.map(e => [e.employee_id, e])); }
function fmt(d, f) { return Utilities.formatDate(d, TZ, f); }
/**
 * The shift that `at` ('yyyy-MM-dd HH:mm', IST) belongs to: dated the day it STARTED, owning the 24 h from its start.
 * left = minutes until the deadline (>= 0 on time, < 0 after it). start = 'yyyy-MM-dd HH:mm'.
 * `start` is the Shifts start time; blank means deadline minus 8 h.
 * Same rule as shiftOf() in the dashboard's lib/time.ts; keep the two in step.
 */
function shiftOf(deadline, at, start) {
  const end = toMin(deadline);
  const st = start ? toMin(start) : (end - SHIFT_MINUTES + 1440) % 1440;
  const len = (end - st + 1440) % 1440 || 1440;
  const m = toMin(at.slice(11, 16));
  const date = m >= st ? at.slice(0, 10) : addDays(at.slice(0, 10), -1);
  return { date: date, start: date + ' ' + hhmm(st), left: len - (m - st + 1440) % 1440 };
}
function addDays(day, n) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
// Sheets turns '2026-12-13' / '2026-12-13 22:00' into dates; read them back in one fixed text form whatever the sheet's locale.
function cellText(v) {
  if (!(v instanceof Date)) return String(v).trim();
  return v.getFullYear() < 1900 ? fmt(v, 'HH:mm') : fmt(v, fmt(v, 'HH:mm:ss') === '00:00:00' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm');
}
function pad(t) { const [h, m] = t.split(':'); return h.padStart(2, '0') + ':' + m.slice(0, 2); }
function toMin(t) { const [h, m] = pad(t).split(':').map(Number); return h * 60 + m; }
