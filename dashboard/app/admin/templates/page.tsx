'use client';
// Admin Panel → Templates: what Meta has (synced live, with approval status and rejection reason), which template each
// message type uses (saved in Settings, which the bot reads), and new templates submitted to Meta for approval.
import { useMemo, useState } from 'react';
import { ArrowClockwise } from '@phosphor-icons/react';
import { useTemplates, useWaAct, useWaStatus } from '@/components/admin/wa.ts';
import { DataTable } from '@/components/DataTable.tsx';
import { useAct, useData } from '@/components/live.tsx';
import { Badge, Card, Notice, PageTitle, btn, btnPrimary, input } from '@/components/ui.tsx';
import type { Template } from '@/lib/meta.ts';
import { KINDS, KIND_NAMES, countVars, renderBody, settingKey, templateFor, type Kind } from '@/lib/reminders.ts';
import { ask } from '@/components/dialog.tsx';

const STATUS: Record<string, string> = { APPROVED: 'approved', PENDING: 'pending', REJECTED: 'rejected', PAUSED: 'paused', DISABLED: 'disabled', IN_APPEAL: 'in appeal' };
const REASON: Record<string, string> = { INVALID_FORMAT: 'The format breaks Meta’s rules (often: variables at the start or end, or too many).',
  ABUSIVE_CONTENT: 'Meta judged the content abusive.', INCORRECT_CATEGORY: 'Wrong category: Meta thinks it is marketing, not utility.',
  PROMOTIONAL: 'Reads as promotional for a utility template.', TAG_CONTENT_MISMATCH: 'The text does not match the category.', SCAM: 'Meta flagged it as a possible scam.' };

export default function Templates() {
  const { data } = useData();
  const { data: st } = useWaStatus();
  const t = useTemplates(!!st?.configured);
  const { busy, msg, act } = useAct();
  const [draft, setDraft] = useState<Draft | null>(null);
  const list = t.data?.templates ?? [];
  // Editing a message = a new version (Meta does not change an approved template): its text is copied into the form below.
  const edit = (k: Kind, chosen: string) => {
    const cur = list.find(x => x.name === chosen && x.language === lang);
    setDraft({ name: nextVersion(chosen, list), category: cur?.category || 'UTILITY', body: cur?.body ?? '', footer: '', samples: [...KINDS[k].sample] });
    requestAnimationFrame(() => document.getElementById('new-template')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const lang = st?.language ?? 'en';
  if (st && !st.configured) return <><PageTitle>Templates</PageTitle><p className="text-sm text-mute">Save the connection on the WhatsApp page first.</p></>;

  return (
    <>
      <PageTitle sub="Every WhatsApp message the bot sends uses a template Meta has approved."
        right={<button className={btn} disabled={t.loading} onClick={t.reload}><ArrowClockwise size={14} className={t.loading ? 'animate-spin' : ''} aria-hidden />Sync from Meta</button>}>
        Templates
      </PageTitle>
      <Notice msg={msg} />
      {t.err && <Notice msg={{ ok: false, text: t.err }} />}
      <p className="mb-4 text-xs text-mute">{t.data ? `Synced ${t.data.synced_at.slice(0, 16)} IST · ${list.length} templates in Meta` : 'Loading from Meta…'}</p>
      <div className="space-y-4">
        <Card title="Template for each message type">
          <ul className="divide-y divide-line">
            {KIND_NAMES.map(k => <KindRow key={k} k={k} chosen={templateFor(data.Settings, k)} list={list} lang={lang} busy={busy}
              onEdit={() => edit(k, templateFor(data.Settings, k))}
              save={name => act({ action: 'setting.set', key: settingKey(k), value: name === KINDS[k].def ? '' : name }, `${KINDS[k].label}: ${name}`)} />)}
          </ul>
          <p className="mt-2 text-xs text-mute">Edit a message: change its text below and submit it as a new version. When Meta approves it (Sync to check), pick it here. Only approved templates with the right number of variables can be picked. The bot uses the new choice from its next run.</p>
        </Card>
        <NewTemplate key={draft?.name ?? 'blank'} start={draft} lang={lang} onDone={() => { setDraft(null); t.reload(); }} />
        <Card title="All templates in Meta" flush>
          <div className="px-5 pb-5">
            <DataTable name="templates" rows={list.map(x => ({ ...x, vars: String(x.vars), status_word: STATUS[x.status] ?? x.status.toLowerCase() }))} cols={[
              { key: 'name', label: 'Name' }, { key: 'language', label: 'Language', filter: true }, { key: 'category', label: 'Category', filter: true },
              { key: 'status_word', label: 'Status', filter: true, render: r => <span className="space-y-1"><Badge value={r.status_word} />
                {r.reason && <span className="block max-w-56 text-xs text-bad">{REASON[r.reason] ?? r.reason}</span>}</span> },
              { key: 'vars', label: 'Variables' }, { key: 'body', label: 'Text', render: r => <span className="block max-w-md whitespace-pre-wrap text-xs">{r.body}</span> },
            ]} />
          </div>
        </Card>
      </div>
    </>
  );
}

type Draft = { name: string; category: string; body: string; footer: string; samples: string[] };
/** checklist_reminder -> checklist_reminder_v2 -> _v3 …, skipping names Meta already has. */
function nextVersion(name: string, list: { name: string }[]): string {
  const base = name.replace(/_v\d+$/, '');
  for (let v = Number(/_v(\d+)$/.exec(name)?.[1] ?? 1) + 1; ; v++) if (!list.some(x => x.name === `${base}_v${v}`)) return `${base}_v${v}`;
}

function KindRow({ k, chosen, list, lang, busy, save, onEdit }: { k: Kind; chosen: string; list: Template[]; lang: string; busy: boolean; save: (n: string) => void; onEdit: () => void }) {
  const need = KINDS[k].params, cur = list.find(x => x.name === chosen && x.language === lang);
  const fits = list.filter(x => x.language === lang && x.status === 'APPROVED' && x.vars === need);
  const base = chosen.replace(/_v\d+$/, '');
  const waiting = list.filter(x => x.language === lang && x.name !== chosen && x.name.replace(/_v\d+$/, '') === base && x.status !== 'APPROVED');
  const problem = !list.length ? '' : !cur ? `not in Meta in language ${lang}` : cur.status !== 'APPROVED' ? `${STATUS[cur.status] ?? cur.status} in Meta, so messages will fail` : cur.vars !== need ? `has ${cur.vars} variables, needs ${need}` : '';
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-48 flex-1">
        <div className="text-sm font-medium">{KINDS[k].label}</div>
        <div className="text-xs text-mute">{need} variable{Number(need) === 1 ? '' : 's'}{problem && <span className="text-bad"> · {chosen} {problem}</span>}</div>
        {cur?.body && <p className="mt-1 max-w-xl whitespace-pre-wrap text-xs">{cur.body}</p>}
        {waiting.map(x => <p key={x.name} className="mt-1 text-xs">New version <code>{x.name}</code>: <Badge value={STATUS[x.status] ?? x.status.toLowerCase()} />
          {x.status === 'REJECTED' ? <span className="text-bad"> {REASON[x.reason] ?? x.reason}</span> : ' Pick it here once approved.'}</p>)}
      </div>
      <button className={btn} disabled={busy || !list.length} onClick={onEdit}>Edit message</button>
      <select className={`${input} w-full sm:w-72`} value={chosen} disabled={busy} aria-label={`Template for ${KINDS[k].label}`} onChange={e => save(e.target.value)}>
        {!fits.some(x => x.name === chosen) && <option value={chosen}>{chosen}{problem ? ' (not usable)' : ''}</option>}
        {fits.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}
      </select>
    </li>
  );
}

function NewTemplate({ lang, onDone, start }: { lang: string; onDone: () => void; start: Draft | null }) {
  const { busy, msg, act } = useWaAct();
  const blank: Draft = { name: '', category: 'UTILITY', body: '', footer: '', samples: [] };
  const [f, setF] = useState<Draft>(start ?? blank);
  const n = useMemo(() => countVars(f.body), [f.body]);
  const samples = Array.from({ length: n }, (_, i) => f.samples[i] ?? '');
  return (
    <Card title={start ? `Edit message: new version ${start.name}` : 'Create a template'} className="scroll-mt-4">
      <span id="new-template" />
      <Notice msg={msg} />
      <form className="grid gap-3 lg:grid-cols-2" onSubmit={async e => {
        e.preventDefault();
        if (!(await ask(`Submit "${f.name}" to Meta for approval? Approval usually takes minutes, sometimes a day. A submitted template cannot be edited here.`))) return;
        if (await act({ action: 'wa.template.create', ...f, language: lang, samples }, r => `Submitted "${f.name}" to Meta: ${String(r.status).toLowerCase()}. Its status shows above; pick it there once approved.`)) { setF(blank); onDone(); }
      }}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm"><span className="mb-1 block text-mute">Name</span>
              <input className={input} required pattern="[a-z0-9_]+" placeholder="checklist_reminder_v2" value={f.name} onChange={e => setF({ ...f, name: e.target.value.toLowerCase() })} /></label>
            <label className="text-sm"><span className="mb-1 block text-mute">Category</span>
              <select className={input} value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>
                <option value="UTILITY">Utility (reminders; cheaper)</option><option value="MARKETING">Marketing</option></select></label>
          </div>
          <label className="block text-sm"><span className="mb-1 block text-mute">Message, with {'{{1}}'}, {'{{2}}'}… where names and times go</span>
            <textarea className={`${input} h-auto min-h-28 py-2`} required maxLength={1024} value={f.body} onChange={e => setF({ ...f, body: e.target.value })}
              placeholder="Hi {{1}}, your checklist is due by {{2}}. Fill it in here: {{3}}" /></label>
          {samples.map((v, i) => (
            <label key={i} className="block text-sm"><span className="mb-1 block text-mute">Example for {`{{${i + 1}}}`} (Meta needs one)</span>
              <input className={input} required value={v} onChange={e => setF({ ...f, samples: samples.map((x, j) => (j === i ? e.target.value : x)) })} /></label>
          ))}
          <label className="block text-sm"><span className="mb-1 block text-mute">Footer (optional)</span>
            <input className={input} maxLength={60} placeholder="KCL Activity Checklist" value={f.footer} onChange={e => setF({ ...f, footer: e.target.value })} /></label>
          <button className={btnPrimary} disabled={busy}>Submit to Meta</button>
          <p className="text-xs text-mute">Language: {lang} (from the connection settings). Meta refuses a message that starts or ends with a variable.</p>
        </div>
        <div>
          <div className="mb-1 text-sm text-mute">Preview</div>
          <div className="rounded-lg bg-[#e7ddd3] p-4">
            <div className="max-w-sm rounded-lg rounded-tl-none bg-white p-3 text-sm shadow-sm">
              <p className="whitespace-pre-wrap">{f.body ? renderBody(f.body, samples.map((v, i) => v || `{{${i + 1}}}`)) : <span className="text-mute">Type the message to see it here.</span>}</p>
              {f.footer && <p className="mt-2 text-xs text-mute">{f.footer}</p>}
            </div>
          </div>
        </div>
      </form>
    </Card>
  );
}
