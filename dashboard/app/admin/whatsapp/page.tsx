'use client';
// Admin Panel → WhatsApp setup: nine numbered steps, each done or not (lib/waSetup.ts), with the controls each needs.
// Secrets are write-only: the page sees their last 4 characters at most.
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CheckCircle, Copy, WarningCircle } from '@phosphor-icons/react';
import { QUALITY, useTemplates, useWaAct, useWaStatus, utc, type WaStatus } from '@/components/admin/wa.ts';
import { KIND_NAMES } from '@/lib/reminders.ts';
import { setupSteps } from '@/lib/waSetup.ts';
import { Badge, Card, Notice, PageTitle, btn, btnPrimary, input } from '@/components/ui.tsx';
import type { PhoneInfo } from '@/lib/meta.ts';
import { ask } from '@/components/dialog.tsx';

export default function WhatsApp() {
  const { data: s, err, reload } = useWaStatus();
  const { busy, msg, act } = useWaAct(reload);
  const tpl = useTemplates(!!s?.configured && !s?.setup.db_problem);
  const [now] = useState(() => Date.now());
  if (err) return <><PageTitle>WhatsApp setup</PageTitle><Notice msg={{ ok: false, text: err }} /></>;
  if (!s) return <PageTitle>WhatsApp setup</PageTitle>;
  const templates = tpl.data ? KIND_NAMES.filter(k => k !== 'test').map(k => ({ kind: k, name: s.chosen[k],
    status: tpl.data!.templates.find(t => t.name === s.chosen[k] && t.language === s.language)?.status ?? '' })) : null;
  const steps = setupSteps({ ...s, ...s.setup, live: s.mode === 'live', templates }, now);
  const p: P = { s, busy, act };
  const body: Record<string, ReactNode> = {
    keys: <Connection {...p} />,
    test: <><CheckConnection {...p} /><TestSend {...p} /></>,
    templates: templates && <TemplateList list={templates} />,
    webhook: <Webhook s={s} />,
    script: <CopyLine label="BOT_URL" value={`${s.setup.site_url.replace(/\/$/, '')}/api/bot/send`} />,
    live: <Sending {...p} />,
  };
  return (
    <>
      <PageTitle sub={s.demo ? 'Demo mode: a pretend Meta answers here. Nothing reaches WhatsApp.' : 'Do the steps in order. Each turns green by itself when it is done.'}>WhatsApp setup</PageTitle>
      <Notice msg={msg} />
      <PauseBar {...p} />
      <p className="mb-3 text-sm text-mute">{steps.filter(x => x.done).length} of {steps.length} steps done</p>
      <ol className="space-y-3">
        {steps.map(st => (
          <li key={st.key}>
            <Card>
              <div className="flex items-start gap-3">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${st.done ? 'bg-good text-white' : 'bg-card2 text-ink ring-1 ring-line'}`} aria-hidden>
                  {st.done ? <CheckCircle size={16} weight="bold" /> : st.n}</span>
                <div className="min-w-0 flex-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">{st.n}. {st.title}<Badge value={st.done ? 'done' : 'not done'} /></h2>
                  {!st.done && st.todo && <p className="mt-2 flex gap-2 rounded-md bg-[#fff7e6] p-3 text-sm text-[#5c3b00] ring-1 ring-[#f5d9a8]"><WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />{st.todo}</p>}
                  {body[st.key] && <div className="mt-3">{body[st.key]}</div>}
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ol>
    </>
  );
}

function PauseBar({ s, busy, act }: P) {
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-3 rounded-md p-3 text-sm ring-1 ${s.paused ? 'bg-[#fdecec] ring-[#f3b7b7]' : 'bg-card ring-line'}`}>
      <span><b>All sending: {s.paused ? 'paused' : 'running'}.</b> {s.paused ? 'Nothing is sent, in live or dry run.' : 'Reminders go out as the rules say.'}</span>
      {s.paused
        ? <button className={btnPrimary} disabled={busy} onClick={() => void act({ action: 'wa.pause', paused: false }, 'Sending resumed.')}>Resume sending</button>
        : <button className={btn} disabled={busy} onClick={async () => {
            if (await ask('Pause all WhatsApp sending? No reminder, follow-up, alert or summary goes out until you resume. They are not sent later.', 'Pause')) void act({ action: 'wa.pause', paused: true }, 'All sending paused.');
          }}>Pause all sending</button>}
    </div>
  );
}

function TemplateList({ list }: { list: { kind: string; name: string; status: string }[] }) {
  return (
    <div className="text-sm">
      <ul className="divide-y divide-line rounded-md ring-1 ring-line">
        {list.map(t => <li key={t.kind} className="flex flex-wrap items-center gap-2 px-3 py-2"><span className="w-24 text-mute">{t.kind}</span>
          <code className="text-xs">{t.name}</code><Badge value={t.status ? t.status.toLowerCase() : 'not at Meta'} /></li>)}
      </ul>
      <Link href="/admin/templates" className={`${btn} mt-3`}>Edit, submit and choose templates</Link>
    </div>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-mute">{label}</span>
      <code className="min-w-0 flex-1 break-all rounded-md bg-card2 px-3 py-2 text-xs ring-1 ring-line">{value}</code>
      <button className={btn} onClick={() => { void navigator.clipboard?.writeText(value); setCopied(true); }}><Copy size={14} aria-hidden />{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

type Act = ReturnType<typeof useWaAct>['act'];
type P = { s: WaStatus; busy: boolean; act: Act };

function Sending({ s, busy, act }: P) {
  const live = s.mode === 'live';
  return (
    <div className="flex flex-wrap items-center gap-2">
      {live
        ? <button className={btn} disabled={busy} onClick={() => void act({ action: 'wa.mode', live: false }, 'Back to dry run: nothing is sent.')}>Back to dry run</button>
        : <button className={btnPrimary} disabled={busy || !!s.go_live_blocker} onClick={async () => {
            if (await ask('Go live? Reminders, follow-ups and alerts will be sent on WhatsApp, and Meta charges KCL per message.', 'Go live')) void act({ action: 'wa.mode', live: true }, 'WhatsApp is live.');
          }}>Go live</button>}
      <span className="text-xs text-mute">{live ? 'Live: messages are sent; Meta charges per message.' : s.go_live_blocker ? `Locked: ${s.go_live_blocker}.` : 'Dry run: messages are logged, not sent.'}</span>
    </div>
  );
}

const SECRETS = [['token', 'Access token', 'token_hint', 'Permanent token of a system user in Meta Business settings.'],
  ['app_secret', 'App secret', 'app_secret_hint', 'Meta app → Settings → Basic. Checks that delivery updates really come from Meta.'],
  ['verify_token', 'Webhook verify token', 'verify_token_hint', 'Any long random text. You type the same text into Meta’s webhook setup.']] as const;

function Connection({ s, busy, act }: P) {
  const [f, setF] = useState({ phone_id: s.phone_id, waba_id: s.waba_id, api_version: s.api_version, language: s.language, token: '', app_secret: '', verify_token: '' });
  const field = (k: keyof typeof f, label: string, hint: string, extra: Record<string, unknown> = {}) => (
    <label className="text-sm"><span className="mb-1 block text-mute">{label}</span>
      <input className={input} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} {...extra} />
      <span className="mt-0.5 block text-[11px] text-mute">{hint}</span></label>
  );
  return (
    <>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={async e => {
        e.preventDefault();
        const r = await act({ action: 'wa.save', ...f }, r2 => `Saved${(r2.changed as string[])?.length ? ` (${(r2.changed as string[]).join(', ')})` : ''}. Send a test before going live.`);
        if (r) setF(x => ({ ...x, token: '', app_secret: '', verify_token: '' }));
      }}>
        {field('phone_id', 'Phone number ID', 'WhatsApp Manager → Phone numbers, or the app’s API Setup.', { required: true, inputMode: 'numeric' })}
        {field('waba_id', 'WhatsApp Business Account ID (WABA ID)', 'WhatsApp Manager → Account tools. Needed for templates.', { required: true, inputMode: 'numeric' })}
        {field('api_version', 'API version', 'Like v21.0. Change only when Meta retires the version.', { required: true })}
        {field('language', 'Template language', 'The code your templates were approved in, e.g. en or en_US.', { required: true })}
        {SECRETS.map(([k, label, h, hint]) => (
          <label key={k} className="text-sm"><span className="mb-1 flex items-center gap-2 text-mute">{label}
            {s[h] ? <span className="inline-flex items-center gap-1 text-[11px] text-good"><CheckCircle size={12} aria-hidden />saved, ends {s[h].replace('…', '')}</span> : <span className="text-[11px]">not set</span>}</span>
            <div className="flex gap-2">
              <input className={input} type="password" autoComplete="off" spellCheck={false} value={f[k]}
                placeholder={s[h] ? 'Paste a new one to replace it' : `Paste the ${label.toLowerCase()}`} onChange={e => setF({ ...f, [k]: e.target.value })} />
              {k === 'verify_token' && <button type="button" className={btn} onClick={() => {
                const b = new Uint8Array(24); crypto.getRandomValues(b);
                setF({ ...f, verify_token: Array.from(b, x => x.toString(16).padStart(2, '0')).join('') });
              }}>Generate</button>}
            </div>
            <span className="mt-0.5 block text-[11px] text-mute">{hint}</span></label>
        ))}
        <div className="flex items-end gap-3 sm:col-span-2">
          <button className={btnPrimary} disabled={busy}>Save settings</button>
          <span className="text-xs text-mute">Secrets are encrypted on the server and never shown again: only their last 4 characters. Saving puts WhatsApp back in dry run until a new test.</span>
        </div>
      </form>
    </>
  );
}

/** Asks Meta for the phone number's details with the saved token: proves the token and IDs work. */
function CheckConnection({ s, busy, act }: P) {
  const [phone, setPhone] = useState<PhoneInfo | null>(null);
  const [checkErr, setCheckErr] = useState('');
  if (!s.configured) return null;
  async function check() {
    setCheckErr(''); setPhone(null);
    const r = await act({ action: 'wa.check' }, 'Connected to Meta.');
    if (r?.phone) setPhone(r.phone as PhoneInfo); else setCheckErr('See the message above.');
  }
  return (
    <div className="mb-4">
      <button className={btn} disabled={busy} onClick={() => void check()}>Check connection</button>
      {phone && <div className="mt-3"><CheckResult p={phone} /></div>}
      {checkErr && <p className="mt-2 flex items-center gap-2 text-sm text-bad"><WarningCircle size={16} aria-hidden />Not connected. {checkErr}</p>}
    </div>
  );
}

function CheckResult({ p }: { p: PhoneInfo }) {
  const rows: [string, string][] = [['Number', p.number], ['Verified name', `${p.verified_name}${p.name_status ? ` (${p.name_status.toLowerCase().replace(/_/g, ' ')})` : ''}`],
    ['Quality rating', QUALITY[p.quality] ?? p.quality], ['Messaging limit', p.limit], ['Business account', `${p.waba_name}${p.review ? ` · review ${p.review.toLowerCase()}` : ''}`]];
  return (
    <div className="mb-4 rounded-md border-l-4 border-good bg-[#dcfff1] p-3 text-sm text-[#164b35]">
      <p className="mb-2 flex items-center gap-2 font-medium"><CheckCircle size={16} aria-hidden />Connected to Meta</p>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">{rows.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-32 shrink-0 opacity-75">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
    </div>
  );
}

function TestSend({ s, busy, act }: P) {
  const { data, err } = useTemplates(s.configured);
  const approved = (data?.templates ?? []).filter(t => t.status === 'APPROVED' && t.language === s.language);
  const [to, setTo] = useState('');
  const [picked, setTpl] = useState('');
  const tpl = picked || (approved.some(t => t.name === s.chosen.test) ? s.chosen.test : approved[0]?.name ?? ''); // default: the test template
  const t = approved.find(x => x.name === tpl);
  return (
    <div>
      {!s.configured ? null : <>
        <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void act({ action: 'wa.test', to, template: tpl }, r => `${String(r.detail)}. Check that phone.`); }}>
          <label className="text-sm"><span className="mb-1 block text-mute">Any WhatsApp number</span>
            <input className={`${input} max-w-52`} required inputMode="tel" placeholder="10-digit mobile" value={to} onChange={e => setTo(e.target.value)} /></label>
          <label className="text-sm"><span className="mb-1 block text-mute">Approved template</span>
            <select className={`${input} max-w-64`} value={tpl} onChange={e => setTpl(e.target.value)} disabled={!approved.length}>
              {approved.map(x => <option key={x.name} value={x.name}>{x.name}{x.vars ? ` (${x.vars} sample values)` : ''}</option>)}
            </select></label>
          <button className={btnPrimary} disabled={busy || !tpl || s.paused}>Send test</button>
        </form>
        {err && <p className="mt-2 text-sm text-bad">{err}</p>}
        {t && <p className="mt-3 rounded-md bg-card2 p-3 text-sm ring-1 ring-line"><span className="mb-1 block text-xs text-mute">They will get</span>{t.body.replace(/\{\{(\d+)\}\}/g, '[sample $1]')}</p>}
        <p className="mt-2 text-xs text-mute">A test is sent even in dry run, so you can check the connection before going live; not while sending is paused.
          {s.tested_at ? ` Last accepted test: ${utc(s.tested_at)} to ${s.tested_to}.` : ' No accepted test since the settings were saved.'}</p>
      </>}
    </div>
  );
}

function Webhook({ s }: { s: WaStatus }) {
  const [copied, setCopied] = useState(false);
  const missing = [!s.app_secret_hint && 'app secret', !s.verify_token_hint && 'verify token'].filter(Boolean).join(' and ');
  return (
    <div>
      <p className="text-sm">Meta tells the site when each message is delivered, read or failed. The Send log shows it.{missing ? ` Needs the ${missing} from step 2.` : ''}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md bg-card2 px-3 py-2 text-xs ring-1 ring-line">{s.webhook_url}</code>
        <button className={btn} onClick={() => { void navigator.clipboard?.writeText(s.webhook_url); setCopied(true); }}><Copy size={14} aria-hidden />{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-mute">
        <li>After the dashboard is deployed, open the Meta app → WhatsApp → Configuration → Webhook → Edit.</li>
        <li>Callback URL: the address above. Verify token: the same text as saved here.</li>
        <li>Verify and save, then under Webhook fields subscribe to <b>messages</b>.</li>
      </ol>
    </div>
  );
}
