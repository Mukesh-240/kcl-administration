// Reminder rules and message types. Pure functions, no I/O. Same rules as reminderRules_() and send() in
// apps-script/kcl_bot.gs; keep the two in step. The sheet is the source of truth, so the bot follows every change.
import { key, upcoming } from './metrics.ts';
import { normalizePhone } from './people.ts';
import type { Row } from './schema.ts';
import { nowIST } from './time.ts';

/**
 * What the bot sends, and the template each uses. The chosen template name is Settings `template_<kind>`; blank means
 * the default. `params` is the exact number of body variables the template must have ({{1}}..{{n}}).
 */
export const KINDS = {
  reminder: { label: 'Reminder, before the deadline', def: 'checklist_reminder', params: 3, sample: ['Ravi Kumar', '17:30', 'https://forms.gle/example'] },
  followup: { label: 'Follow-up, after the deadline', def: 'checklist_followup', params: 3, sample: ['Ravi Kumar', '17:30', 'https://forms.gle/example'] },
  alert: { label: 'Alert to manager or MD', def: 'checklist_manager_alert', params: 3, sample: ['Ravi Kumar', '70159', '17:30'] },
  summary: { label: 'Shift summary to managers', def: 'checklist_shift_summary', params: 6,
    sample: ['General', '2026-12-14', '2', 'Ravi Kumar (70159), Arun S (70193, late)', '1', 'Priya M (70265)'] },
  test: { label: 'Connection test', def: 'kcl_connection_test', params: 0, sample: [] as string[] },
} as const;
export type Kind = keyof typeof KINDS;
export const KIND_NAMES = Object.keys(KINDS) as Kind[];
export const TEMPLATE_RE = /^[a-z0-9_]{1,512}$/;
export const settingKey = (k: Kind): string => `template_${k}`;
export const MD_PHONE = 'md_phone';
export const PAUSED = 'whatsapp_paused';

const setting = (settings: Row[], k: string) => (settings.find(r => key(r.key) === k)?.value ?? '').trim();
export const templateFor = (settings: Row[], kind: Kind): string => setting(settings, settingKey(kind)) || KINDS[kind].def;
export const isPaused = (settings: Row[]): boolean => ['yes', 'y', 'true', 'paused'].includes(key(setting(settings, PAUSED)));

export type Recipients = { employee: boolean; manager: boolean; md: boolean };
/** "Employee", "Employee + manager", "Manager, MD"... -> who gets it. Null when unreadable or empty. */
export function parseSendTo(v: string): Recipients | null {
  const parts = String(v ?? '').split(/[+,&/]/).map(key).filter(Boolean);
  const to = { employee: false, manager: false, md: false };
  for (const p of parts) {
    if (p === 'employee') to.employee = true;
    else if (p === 'manager') to.manager = true;
    else if (p === 'md') to.md = true;
    else return null;
  }
  return to.employee || to.manager || to.md ? to : null;
}
export const formatSendTo = (r: Recipients): string =>
  [r.employee && 'Employee', r.manager && 'Manager', r.md && 'MD'].filter(Boolean).join(' + ');

export type Rule = {
  rule_id: string; row: string; minutes: number; when: 'before' | 'after'; offset: number; to: Recipients | null;
  template: string; active: boolean; problem: string; raw: Row;
};
/** Every row of the Reminders tab, readable or not (problem says why the bot skips it). Sorted by time. */
export function parseRules(rows: Row[]): Rule[] {
  return rows.filter(r => Object.keys(r).some(k => k !== '_row' && (r[k] ?? '') !== '')).map((r): Rule => {
    const m = Number(r.minutes), w = key(r.when), to = parseSendTo(r.send_to ?? ''), t = (r.template ?? '').trim();
    const when = w === 'after deadline' ? 'after' : 'before';
    const problem = !Number.isInteger(m) || m < 1 || m > 720 ? 'minutes must be a whole number from 1 to 720'
      : !['before deadline', 'after deadline'].includes(w) ? 'when must be Before deadline or After deadline'
        : !to ? 'send to must be Employee, Manager and/or MD' : t && !TEMPLATE_RE.test(t) ? 'template name is not valid' : '';
    return { rule_id: r.rule_id ?? '', row: r._row ?? '', minutes: m, when, offset: when === 'after' ? m : -m, to, template: t,
      active: !['n', 'no'].includes(key(r.active)), problem, raw: r };
  }).sort((a, b) => a.offset - b.offset);
}
/** The rules the bot uses: on and readable. */
export const liveRules = (rows: Row[]): Rule[] => parseRules(rows).filter(r => r.active && !r.problem);

/** The template a rule sends to the employee; managers and the MD always get the alert template. */
export const ruleTemplate = (r: Rule, settings: Row[]): string => r.template || templateFor(settings, r.when === 'after' ? 'followup' : 'reminder');

export type Recipient = 'employee' | 'manager' | 'md';
export type Planned = {
  at: string; employee: Row; rule: Rule; recipient: Recipient; who: string; phone: string;
  kind: Kind; template: string; params: string[];
};

/** "yyyy-MM-dd HH:mm[:ss]" IST + minutes -> "yyyy-MM-dd HH:mm". */
export function addMinutes(at: string, m: number): string {
  return nowIST(new Date(Date.parse(at.slice(0, 16).replace(' ', 'T') + ':00+05:30') + m * 60000)).slice(0, 16);
}

/** The parameters each message kind fills in, in template order. */
export function paramsFor(kind: Kind, e: Row): string[] {
  return kind === 'alert' ? [e.name || e.employee_id, e.employee_id, e.deadline] : [e.name || e.employee_id, e.deadline, e.form_link || ''];
}

type PlanInput = { Employees: Row[]; Submissions: Row[]; Reminders: Row[]; Settings: Row[]; Managers: Row[] };

/**
 * Messages the bot will send in the next `horizon` minutes, as things stand: for each pending person (tracked, working,
 * no submission yet), each active rule whose time is still ahead. A submission cancels them all.
 */
export function plannedMessages(s: PlanInput, now: string, horizon = 24 * 60): Planned[] {
  const rules = liveRules(s.Reminders), md = normalizePhone(setting(s.Settings, MD_PHONE)).phone;
  const managers = new Map(s.Managers.filter(m => m.title && key(m.active) !== 'n').map(m => [key(m.title), m]));
  const out: Planned[] = [];
  for (const u of upcoming(s.Employees, s.Submissions, now)) {
    if (u.minutesLeft === null) continue;
    const e = u.employee, mgr = managers.get(key(e.manager_id));
    for (const rule of rules) {
      const inMin = u.minutesLeft + rule.offset;
      if (inMin <= 0 || inMin > horizon) continue;
      const at = addMinutes(now, inMin), own: Kind = rule.when === 'after' ? 'followup' : 'reminder';
      if (rule.to?.employee) out.push({ at, employee: e, rule, recipient: 'employee', who: e.name || e.employee_id,
        phone: normalizePhone(e.phone).phone, kind: own, template: ruleTemplate(rule, s.Settings), params: paramsFor(own, e) });
      if (rule.to?.manager) out.push({ at, employee: e, rule, recipient: 'manager', who: mgr?.title || e.manager_id || '(no manager)',
        phone: normalizePhone(mgr?.phone).phone, kind: 'alert', template: templateFor(s.Settings, 'alert'), params: paramsFor('alert', e) });
      if (rule.to?.md) out.push({ at, employee: e, rule, recipient: 'md', who: 'MD', phone: md, kind: 'alert',
        template: templateFor(s.Settings, 'alert'), params: paramsFor('alert', e) });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.who.localeCompare(b.who));
}

/** Template body with {{n}} filled in. Unknown variables are left visible so a mismatch shows in the preview. */
export const renderBody = (body: string, params: string[]): string =>
  body.replace(/\{\{(\d+)\}\}/g, (m, n) => params[Number(n) - 1] ?? m);
export const countVars = (body: string): number => Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1])));

/** Templates the bot may send right now: one per kind (Settings) plus any rule override. Name -> kind(s). */
export function allowedTemplates(settings: Row[], reminders: Row[]): Map<string, Set<Kind>> {
  const out = new Map<string, Set<Kind>>();
  const add = (t: string, k: Kind) => out.set(t, new Set([...(out.get(t) ?? []), k]));
  KIND_NAMES.forEach(k => add(templateFor(settings, k), k));
  liveRules(reminders).filter(r => r.template).forEach(r => add(r.template, r.when === 'after' ? 'followup' : 'reminder'));
  return out;
}
