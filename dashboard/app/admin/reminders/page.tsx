'use client';
// Admin Panel → Reminders: the rules the bot follows (Reminders tab), the MD's number, a preview of each message, what
// will go out in the next 24 hours, and "Send now". The bot re-plans within 5 minutes of a rule change; no script edit.
import { useMemo, useState } from 'react';
import { PaperPlaneTilt, PencilSimple, Plus } from '@phosphor-icons/react';
import { useTemplates, useWaAct, useWaStatus } from '@/components/admin/wa.ts';
import { useAct, useData, useLive } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, Segmented, btn, btnOn, btnPrimary, input } from '@/components/ui.tsx';
import type { Template } from '@/lib/meta.ts';
import { setting } from '@/lib/metrics.ts';
import { KINDS, MD_PHONE, formatSendTo, paramsFor, parseRules, plannedMessages, renderBody, ruleTemplate, templateFor, type Rule } from '@/lib/reminders.ts';
import type { Row } from '@/lib/schema.ts';
import { ask } from '@/components/dialog.tsx';

type Draft = { rule_id?: string; minutes: string; when: 'before' | 'after'; to: { employee: boolean; manager: boolean; md: boolean }; template: string };
const blank: Draft = { minutes: '30', when: 'before', to: { employee: true, manager: false, md: false }, template: '' };
const describe = (r: { minutes: number | string; when: string }) => `${r.minutes} min ${r.when === 'after' ? 'after' : 'before'} the deadline`;

export default function Reminders() {
  const { data, fetchedAt } = useData();
  const { data: st } = useWaStatus();
  const tpl = useTemplates(!!st?.configured);
  const { busy, msg, act } = useAct();
  const [edit, setEdit] = useState<Draft | null>(null);
  const rules = useMemo(() => parseRules(data.Reminders), [data.Reminders]);
  const templates = tpl.data?.templates ?? [];
  const body = (name: string) => templates.find(t => t.name === name && t.language === (st?.language ?? 'en'));

  const save = async (d: Draft) => {
    if (await act({ action: 'reminder.save', ...d, minutes: Number(d.minutes) }, d.rule_id ? `Rule ${d.rule_id} saved. The bot follows it within 5 minutes.` : 'Rule added. The bot follows it within 5 minutes.')) setEdit(null);
  };

  return (
    <>
      <PageTitle sub="When WhatsApp reminders go out and to whom. Changes reach the bot within 5 minutes; no script edits.">Reminders</PageTitle>
      <Notice msg={msg} />
      <div className="space-y-4">
        <Card title="Rules" right={!edit && <button className={btnPrimary} onClick={() => setEdit({ ...blank })}><Plus size={14} aria-hidden />Add rule</button>}>
          {edit && !edit.rule_id && <RuleForm draft={edit} templates={templates} settings={data.Settings} busy={busy} onSave={save} onCancel={() => setEdit(null)} />}
          <ul className="divide-y divide-line">
            {rules.map(r => edit?.rule_id && edit.rule_id === r.rule_id
              ? <li key={r.row} className="py-3"><RuleForm draft={edit} templates={templates} settings={data.Settings} busy={busy} onSave={save} onCancel={() => setEdit(null)} /></li>
              : <RuleRow key={r.row} r={r} settings={data.Settings} busy={busy} onEdit={() => setEdit({ rule_id: r.rule_id, minutes: String(r.minutes), when: r.when,
                  to: r.to ?? { employee: true, manager: false, md: false }, template: r.template })}
                  onToggle={async () => {
                    if (r.active && !(await ask(`Switch off "${describe(r)}"? Nobody gets this message until it is switched on again.`))) return;
                    void act({ action: 'reminder.active', rule_id: r.rule_id, active: !r.active }, `Rule ${r.rule_id} switched ${r.active ? 'off' : 'on'}`);
                  }} />)}
          </ul>
          {!rules.length && <p className="text-sm text-mute">No rules: no reminders are sent. Add one.</p>}
          <p className="mt-2 text-xs text-mute">A person who submits gets nothing more. If the bot runs late, it sends only the latest message due, never two at once.</p>
        </Card>

        <MdNumber value={setting(data, MD_PHONE)} busy={busy} act={act} />
        <Preview rules={rules.filter(r => r.active && !r.problem)} people={data.Employees} settings={data.Settings} body={body} synced={!!tpl.data} />
        <Upcoming now={fetchedAt} live={st?.mode === 'live'} paused={!!st?.paused} />
      </div>
    </>
  );
}

function RuleRow({ r, settings, busy, onEdit, onToggle }: { r: Rule; settings: Row[]; busy: boolean; onEdit: () => void; onToggle: () => void }) {
  const tpl = ruleTemplate(r, settings);
  return (
    <li className={`flex flex-wrap items-center gap-x-4 gap-y-2 py-3 ${r.active ? '' : 'opacity-60'}`}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{describe(r)}{!r.active && <Badge value="off" />}</div>
        <div className="mt-0.5 text-xs text-mute">To {r.to ? formatSendTo(r.to) : '?'} · {r.to?.employee ? `${tpl}${r.template ? '' : ' (default)'}` : ''}
          {(r.to?.manager || r.to?.md) && `${r.to?.employee ? ' · ' : ''}alert: ${templateFor(settings, 'alert')}`}</div>
        {r.problem && <div className="mt-0.5 text-xs text-bad">The bot skips this rule: {r.problem}.</div>}
        {!r.rule_id && <div className="mt-0.5 text-xs text-bad">No rule ID yet: it gets one at the next rebuild, then it can be edited here.</div>}
      </div>
      {r.rule_id && <span className="flex basis-full gap-1 sm:basis-auto">
        <button className={btn} disabled={busy} onClick={onEdit}><PencilSimple size={14} aria-hidden />Edit</button>
        <button className={btn} disabled={busy} onClick={onToggle}>{r.active ? 'Switch off' : 'Switch on'}</button>
      </span>}
    </li>
  );
}

function RuleForm({ draft, templates, settings, busy, onSave, onCancel }: { draft: Draft; templates: Template[]; settings: Row[]; busy: boolean;
  onSave: (d: Draft) => void; onCancel: () => void }) {
  const [d, setD] = useState(draft);
  const kind = d.when === 'after' ? 'followup' : 'reminder';
  const fits = templates.filter(t => t.status === 'APPROVED' && t.vars === KINDS[kind].params);
  const who = (k: keyof Draft['to'], label: string) => (
    <button type="button" aria-pressed={d.to[k]} className={d.to[k] ? btnOn : btn} onClick={() => setD({ ...d, to: { ...d.to, [k]: !d.to[k] } })}>{d.to[k] ? '✓ ' : ''}{label}</button>
  );
  return (
    <form className="mb-3 space-y-3 rounded-md bg-card2 p-3 ring-1 ring-line" onSubmit={e => { e.preventDefault(); onSave(d); }}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input className={`${input} max-w-20`} type="number" min={1} max={720} step={1} required aria-label="Minutes" value={d.minutes} onChange={e => setD({ ...d, minutes: e.target.value })} />
        minutes
        <Segmented value={d.when} onChange={w => setD({ ...d, when: w })} options={[{ v: 'before', label: 'before' }, { v: 'after', label: 'after' }]} />
        the deadline
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Send to">Send to {who('employee', 'Employee')}{who('manager', 'Their manager')}{who('md', 'MD')}</div>
      {d.to.employee && <label className="flex flex-wrap items-center gap-2 text-sm">Employee’s template
        <select className={`${input} max-w-xs`} value={d.template} onChange={e => setD({ ...d, template: e.target.value })}>
          <option value="">Default: {templateFor(settings, kind)}</option>
          {fits.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
          {d.template && !fits.some(t => t.name === d.template) && <option value={d.template}>{d.template}</option>}
        </select></label>}
      {(d.to.manager || d.to.md) && <p className="text-xs text-mute">Managers and the MD get the alert template ({templateFor(settings, 'alert')}); change it on Templates.</p>}
      <div className="flex gap-2"><button className={btnPrimary} disabled={busy}>Save rule</button><button type="button" className={btn} onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function MdNumber({ value, busy, act }: { value: string; busy: boolean; act: ReturnType<typeof useAct>['act'] }) {
  const [v, setV] = useState(value);
  return (
    <Card title="MD’s WhatsApp number">
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void act({ action: 'setting.set', key: MD_PHONE, value: v }, v ? 'MD number saved.' : 'MD number cleared.'); }}>
        <input className={`${input} max-w-56`} inputMode="tel" placeholder="10-digit mobile" aria-label="MD WhatsApp number" value={v} onChange={e => setV(e.target.value)} />
        <button className={btn} disabled={busy || v === value}>Save</button>
        <span className="text-xs text-mute">{value ? `Saved: ${value}. Used by rules that send to the MD.` : 'Not set: rules that send to the MD log “no number”.'}</span>
      </form>
    </Card>
  );
}

const FALLBACK: Record<string, string> = { reminder: 'Hi {{1}}, please submit your checklist by {{2}}. {{3}}',
  followup: 'Hi {{1}}, your checklist was due at {{2}}. Please submit it now. {{3}}', alert: '{{1}} ({{2}}) has not submitted the checklist due at {{3}}.' };

function Preview({ rules, people, settings, body, synced }: { rules: Rule[]; people: Row[]; settings: Row[]; body: (n: string) => Template | undefined; synced: boolean }) {
  const [ri, setRi] = useState(0);
  const [pi, setPi] = useState(0);
  const r = rules[Math.min(ri, rules.length - 1)];
  const e = people.filter(x => x.tracked === 'yes')[pi] ?? people[0];
  if (!r || !e) return null;
  const msgs = [r.to?.employee && { who: e.name, kind: r.when === 'after' ? 'followup' : 'reminder', template: ruleTemplate(r, settings) },
    (r.to?.manager || r.to?.md) && { who: [r.to?.manager && 'Manager', r.to?.md && 'MD'].filter(Boolean).join(' and '), kind: 'alert', template: templateFor(settings, 'alert') },
  ].filter(Boolean) as { who: string; kind: 'reminder' | 'followup' | 'alert'; template: string }[];
  return (
    <Card title="Message preview">
      <div className="mb-3 flex flex-wrap gap-2">
        <select className={`${input} max-w-xs`} aria-label="Rule" value={ri} onChange={x => setRi(Number(x.target.value))}>
          {rules.map((x, i) => <option key={x.row} value={i}>{describe(x)}</option>)}</select>
        <select className={`${input} max-w-xs`} aria-label="Example person" value={pi} onChange={x => setPi(Number(x.target.value))}>
          {people.filter(x => x.tracked === 'yes').map((x, i) => <option key={x.employee_id} value={i}>{x.name} ({x.employee_id})</option>)}</select>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {msgs.map(m => {
          const t = body(m.template), text = renderBody(t?.body ?? FALLBACK[m.kind], paramsFor(m.kind, e));
          return (
            <div key={m.who} className="rounded-lg bg-[#e7ddd3] p-3">
              <div className="mb-1 text-xs text-[#54656f]">To {m.who} · {m.template}{!t && (synced ? ' (not in Meta!)' : '')}</div>
              <div className="rounded-lg rounded-tl-none bg-white p-3 text-sm shadow-sm"><p className="whitespace-pre-wrap break-words">{text}</p></div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Upcoming({ now, live, paused }: { now: string; live: boolean; paused: boolean }) {
  const { data } = useData();
  const { refresh } = useLive();
  const { busy, msg, act } = useWaAct(() => void refresh());
  const plan = useMemo(() => plannedMessages(data, now), [data, now]);
  const pending = useMemo(() => [...new Map(plan.filter(p => p.recipient === 'employee').map(p => [p.employee.employee_id, p.employee])).values()], [plan]);
  const mode = paused ? 'Sending is paused: nothing will go out.' : live ? 'Live: real WhatsApp messages, charged by Meta.' : 'Dry run: messages are logged, not sent.';
  const sendNow = async (id?: string, who?: string) => {
    if (!(await ask(`Send the reminder now to ${who ?? `everyone pending (${pending.length})`}? ${mode}`))) return;
    void act({ action: 'wa.sendnow', employee_id: id }, r => String(r.detail));
  };
  return (
    <Card title={`Coming up in the next 24 hours (${plan.length})`} right={pending.length > 0 &&
      <button className={btnPrimary} disabled={busy} onClick={() => sendNow()}><PaperPlaneTilt size={14} aria-hidden />Send now to everyone pending ({pending.length})</button>}>
      <Notice msg={msg} />
      <p className="mb-3 text-xs text-mute">{mode} A submission cancels the rest for that person.</p>
      {!plan.length && <p className="text-sm text-mute">Nothing due: everyone has submitted, or no rule falls in the next 24 hours.</p>}
      <ul className="divide-y divide-line">
        {plan.slice(0, 60).map((p, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
            <span className="w-12 shrink-0 tabular-nums sm:w-24">{p.at.slice(11)}{p.at.slice(0, 10) !== now.slice(0, 10) && <span className="block text-[11px] text-mute">{p.at.slice(5, 10)}</span>}</span>
            <span className="min-w-0 flex-1">{p.recipient === 'employee' ? p.who : `${p.who} about ${p.employee.name}`}
              <span className="block text-xs text-mute">{describe(p.rule)} · {p.template}{p.phone ? '' : ' · no number'}</span></span>
            {p.recipient === 'employee' && <button className={btn} disabled={busy} onClick={() => sendNow(p.employee.employee_id, p.employee.name)}>Send now</button>}
          </li>
        ))}
      </ul>
      {plan.length > 60 && <p className="mt-2 text-xs text-mute">And {plan.length - 60} more.</p>}
    </Card>
  );
}
