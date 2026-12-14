// Owner actions on reminder rules (Reminders tab) and message settings (Settings: template per message type, MD's
// number). The bot reads both on every run, so a change applies at its next run with no script edit. Never deletes:
// a rule is switched off. The owner check is in app/api/admin/route.ts; each change returns its Audit log rows.
import { BadRequest, type LogEntry, type ModelWriter } from './checklistAdmin.ts';
import { nextId } from './checklists.ts';
import { key } from './metrics.ts';
import { normalizePhone } from './people.ts';
import { KIND_NAMES, MD_PHONE, TEMPLATE_RE, formatSendTo, parseSendTo, settingKey } from './reminders.ts';
import type { Row, Snapshot } from './schema.ts';

const fail = (m: string): never => { throw new BadRequest(m); };
const SETTING_KEYS = new Set([MD_PHONE, ...KIND_NAMES.map(settingKey)]);
const ACTIONS = new Set(['reminder.save', 'reminder.active', 'setting.set']);
export const isReminderAction = (a: unknown): boolean => typeof a === 'string' && ACTIONS.has(a);

const template = (v: unknown): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t && !TEMPLATE_RE.test(t)) fail('A template name is lowercase letters, digits and _ (as in Meta)');
  return t;
};

/** A rule row from the form: whole minutes 1-720, before/after, at least one recipient, optional template. */
export function validateRule(b: Record<string, unknown>): Record<string, string> {
  const m = Number(b.minutes);
  if (!Number.isInteger(m) || m < 1 || m > 720) fail('Minutes must be a whole number from 1 to 720');
  if (b.when !== 'before' && b.when !== 'after') fail('Choose before or after the deadline');
  const to = b.to as Record<string, unknown> | undefined;
  const send = parseSendTo([to?.employee && 'employee', to?.manager && 'manager', to?.md && 'md'].filter(Boolean).join('+'));
  if (!send) fail('Choose who gets it: employee, manager and/or MD');
  return { minutes: String(m), when: b.when === 'after' ? 'After deadline' : 'Before deadline', send_to: formatSendTo(send!), template: template(b.template) };
}

async function upsertSetting(w: ModelWriter, snap: Snapshot, k: string, value: string): Promise<LogEntry[]> {
  const old = snap.Settings.find(r => key(r.key) === k);
  if ((old?.value ?? '') === value) fail('Nothing changed');
  if (old) await w.updateMany('Settings', [{ where: r => key(r.key) === k, patch: { value } }]);
  else await w.appendRow('Settings', { key: k, value });
  return [{ action: 'setting.set', target: k, field: 'value', old_value: old?.value ?? '', new_value: value }];
}

export async function applyReminderAction(b: Record<string, unknown>, snap: Snapshot, w: ModelWriter): Promise<LogEntry[]> {
  const rules = snap.Reminders;
  const find = (id: unknown): Row => (typeof id === 'string' && /^RM\d{3,6}$/.test(id) && rules.find(r => r.rule_id === id)) || fail(`Rule ${String(id)} not found`);
  switch (b.action) {
    case 'reminder.save': {
      const next = validateRule(b);
      if (!b.rule_id) {
        const row = { rule_id: nextId(rules, 'rule_id', 'RM', 3), ...next, active: 'Y' };
        await w.appendRow('Reminders', row);
        return [{ action: 'reminder.add', target: row.rule_id, new_value: `${next.minutes} min ${next.when.toLowerCase()} → ${next.send_to}${next.template ? ` (${next.template})` : ''}` }];
      }
      const old = find(b.rule_id);
      const changed = Object.keys(next).filter(f => (old[f] ?? '') !== next[f]);
      if (!changed.length) fail('Nothing changed');
      await w.updateMany('Reminders', [{ where: r => r.rule_id === old.rule_id, patch: Object.fromEntries(changed.map(f => [f, next[f]])) }]);
      return changed.map(f => ({ action: 'reminder.edit', target: old.rule_id, field: f, old_value: old[f] ?? '', new_value: next[f] }));
    }
    case 'reminder.active': {
      const old = find(b.rule_id), active = b.active ? 'Y' : 'N';
      if ((['n', 'no'].includes(key(old.active)) ? 'N' : 'Y') === active) fail(`Already ${active === 'Y' ? 'on' : 'off'}`);
      await w.updateMany('Reminders', [{ where: r => r.rule_id === old.rule_id, patch: { active } }]);
      return [{ action: `reminder.${active === 'Y' ? 'enable' : 'disable'}`, target: old.rule_id, field: 'active', old_value: old.active ?? '', new_value: active }];
    }
    case 'setting.set': {
      const k = typeof b.key === 'string' ? b.key : '';
      if (!SETTING_KEYS.has(k)) fail('This setting cannot be changed here');
      const raw = typeof b.value === 'string' ? b.value.trim() : '';
      if (k === MD_PHONE) {
        const { phone } = normalizePhone(raw);
        if (raw && !phone) fail('MD WhatsApp number: 10-digit mobile number, or 91 and the number');
        return upsertSetting(w, snap, k, phone);
      }
      return upsertSetting(w, snap, k, template(raw)); // blank = back to the default template for this type
    }
    default: return fail('Unknown action');
  }
}
