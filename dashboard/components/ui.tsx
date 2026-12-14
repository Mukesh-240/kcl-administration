'use client';
// Visual building blocks in a quiet enterprise style: panels, status pills, KPI strip, chart with hover, ranked lists.
import Image from 'next/image';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Rank } from '@/lib/metrics.ts';

// Status pill: a coloured dot plus the word, on a hairline outline. The word carries the meaning.
export const STATUS = {
  'on time': { color: 'var(--color-good)' },
  late: { color: 'var(--color-warn)' },
  'not submitted': { color: 'var(--color-bad)' },
  pending: { color: 'var(--color-info)' },
} as const;
const OTHER: Record<string, string> = {
  yes: STATUS['on time'].color, open: STATUS['on time'].color, delivered: STATUS['on time'].color, read: STATUS['on time'].color,
  sent: STATUS.pending.color, failed: STATUS['not submitted'].color, closed: '#a1a1aa', no: '#a1a1aa',
  approved: STATUS['on time'].color, rejected: STATUS['not submitted'].color, pending: STATUS.pending.color,
  paused: STATUS.late.color, 'no number': STATUS.late.color, accepted: STATUS.pending.color,
};

export function Dot({ color }: { color: string }) {
  return <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />;
}

export function Badge({ value }: { value: string }) {
  if (!value) return null;
  const v = value.toLowerCase();
  const color = STATUS[v as keyof typeof STATUS]?.color ?? OTHER[v] ?? '#a1a1aa';
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-card px-2 py-0.5 text-xs font-medium text-ink">
      <Dot color={color} /><span className="first-letter:uppercase">{value}</span>
    </span>
  );
}

export function Card({ title, children, right, className = '', flush = false }: {
  title?: ReactNode; children: ReactNode; right?: ReactNode; className?: string; flush?: boolean;
}) {
  return (
    <section className={`glass animate-rise overflow-hidden ${className}`}>
      {(title || right) && (
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-5 pt-3">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>{right}
        </header>
      )}
      <div className={flush ? 'pt-2' : 'px-5 pb-5 pt-3'}>{children}</div>
    </section>
  );
}

export function PageTitle({ children, sub, right, crumb }: { children: ReactNode; sub?: ReactNode; right?: ReactNode; crumb?: ReactNode }) {
  return (
    <div className="mb-6 animate-rise">
      <div className="mb-1.5 text-[13px] text-mute">{crumb ?? 'KCL Management'}</div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.015em] text-ink sm:text-[28px]">{children}</h1>
        {right}
      </div>
      {sub && <p className="mt-1 text-sm text-mute">{sub}</p>}
    </div>
  );
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Animates from the previous value to the new one. */
export function useCountUp(target: number, ms = 600): number {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const dur = reduced() ? 0 : ms;
    const start = performance.now(), a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = dur ? Math.min(1, (t - start) / dur) : 1, e = 1 - Math.pow(1 - k, 3);
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

export type Kpi = { label: string; value: number | null; suffix?: string; tone: string; hint?: ReactNode };

function KpiCell({ k, wide }: { k: Kpi; wide: boolean }) {
  const n = useCountUp(k.value ?? 0);
  return (
    <div className={`bg-card px-4 py-3 sm:px-5 sm:py-4 ${wide ? 'col-span-2 md:col-span-1' : ''}`}>
      <div className="flex items-center gap-2 text-[13px] font-medium text-mute"><Dot color={k.tone} /><span className="truncate">{k.label}</span></div>
      <div className="mt-1.5 text-2xl font-semibold leading-none sm:mt-2 sm:text-[28px] tracking-[-0.02em] tabular-nums text-ink">{k.value === null ? '–' : `${Math.round(n)}${k.suffix ?? ''}`}</div>
      {k.hint && <div className="mt-1.5 truncate text-xs text-mute sm:mt-2">{k.hint}</div>}
    </div>
  );
}

/** KPI strip: one panel split by hairlines; 2 columns on phones. */
export function KpiStrip({ items }: { items: Kpi[] }) {
  return (
    <div className="glass grid grid-cols-2 gap-px overflow-hidden !bg-line md:grid-cols-[repeat(var(--n),minmax(0,1fr))]"
      style={{ '--n': items.length } as CSSProperties}>
      {items.map((k, i) => <KpiCell key={k.label} k={k} wide={items.length % 2 === 1 && i === items.length - 1} />)}
    </div>
  );
}

export type Metric = { label: string; value: number | null; suffix?: string; tone: string; icon: ReactNode; hint?: ReactNode; spark?: ReactNode; format?: (n: number) => string };

/** KPI tile: label + duotone icon, big number, hint, optional sparkline on the right. */
export function MetricTile({ m }: { m: Metric }) {
  const n = useCountUp(m.value ?? 0);
  return (
    <div className="glass flex flex-col p-4 transition-shadow hover:shadow-[0_4px_16px_rgb(0_0_0/0.06)] sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-mute">{m.label}</span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${m.tone} 10%, white)`, color: m.tone }} aria-hidden>{m.icon}</span>
      </div>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
        <div className="min-w-0">
          <div className="text-[30px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">{m.value === null ? '–' : `${m.format ? m.format(n) : Math.round(n)}${m.suffix ?? ''}`}</div>
          {m.hint && <div className="mt-2 truncate text-xs text-mute">{m.hint}</div>}
        </div>
        {m.spark && <div className="w-full shrink-0 sm:w-24">{m.spark}</div>}
      </div>
    </div>
  );
}

/** Brand mark: the KCL "K" from kcl.co.in (public/kcl-mark.png). */
export function Logo({ size = 28 }: { size?: number }) {
  return <Image src="/kcl-mark.png" alt="" width={size} height={size} className="shrink-0" priority />;
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
/** Neutral initials avatar: one tone for everyone so colour stays reserved for status. */
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full border border-line bg-hover font-medium text-[#3f3f46]"
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }} aria-hidden>{initials(name)}</span>
  );
}

function RankRow({ r, place, top }: { r: Rank; place: number; top: boolean }) {
  const name = r.employee.name || r.employee.employee_id;
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="w-4 text-right text-[13px] tabular-nums text-mute">{place + 1}</span>
      <Avatar name={name} size={30} />
      <div className="min-w-0 flex-1">
        <a href={`/employees/${encodeURIComponent(r.employee.employee_id)}`} className="block truncate font-medium text-ink hover:text-accent">{name}</a>
        <div className="truncate text-xs text-mute">{r.employee.shift || '–'} · {r.onTime} on time · {r.late} late · {r.notSubmitted} missed</div>
      </div>
      <div className="w-16 shrink-0 text-right sm:w-28">
        <span className="font-semibold tabular-nums">{Math.round(r.score)}</span>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-hover">
          <div className="h-full origin-left animate-grow-x rounded-full" style={{ width: `${r.score}%`, background: top ? 'var(--color-good)' : 'var(--color-bad)', animationDelay: `${place * 60}ms` }} />
        </div>
      </div>
    </li>
  );
}

function RankList({ title, tone, rows, top, empty }: { title: string; tone: string; rows: Rank[]; top: boolean; empty: string }) {
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line pb-2 text-[13px] font-medium text-mute"><Dot color={tone} />{title}</div>
      {rows.length ? <ol className="stagger divide-y divide-line">{rows.map((r, i) => <RankRow key={r.employee.employee_id} r={r} place={i} top={top} />)}</ol>
        : <p className="py-6 text-sm text-mute">{empty}</p>}
    </div>
  );
}

export function Leaderboard({ top, bottom }: { top: Rank[]; bottom: Rank[] }) {
  if (!top.length) return <p className="text-sm text-mute">No submissions in this period yet.</p>;
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <RankList title="Top 3" tone="var(--color-good)" rows={top} top empty="" />
      <RankList title="Bottom 3 · needs attention" tone="var(--color-bad)" rows={bottom} top={false} empty="Not enough people to rank a bottom group." />
    </div>
  );
}

/** Segmented control (Jira-style button group). */
export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-hover p-0.5" role="group">
      {options.map(o => (
        <button key={String(o.v)} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}
          className={`rounded-md px-3 py-1 text-[13px] font-medium transition-[color,background-color,box-shadow] ${value === o.v ? 'bg-card text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-mute hover:text-ink'}`}>{o.label}</button>
      ))}
    </div>
  );
}

export const btn = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-line bg-card px-3 text-[13px] font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[background-color,transform] hover:bg-hover active:scale-[0.98] disabled:opacity-40';
export const btnOn = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-ink bg-ink px-3 text-[13px] font-medium text-white';
export const btnPrimary = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium text-white shadow-[0_1px_2px_rgb(0_0_0/0.08)] transition-[background-color,transform] hover:bg-[#1d48b8] active:scale-[0.98] disabled:opacity-40';
export const input = 'h-9 w-full rounded-md border border-line bg-card px-2.5 text-sm text-ink placeholder:text-mute/70 transition-[border-color,box-shadow] hover:border-[#d4d4d8] focus:border-accent focus:shadow-[0_0_0_3px_rgb(37_87_214/0.15)] focus:outline-none';

export function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return <p role={msg.ok ? 'status' : 'alert'} className={`mb-3 rounded-md border-l-4 px-3 py-2 text-sm ${msg.ok ? 'border-good bg-[#dcfff1] text-[#164b35]' : 'border-bad bg-[#ffeceb] text-[#5d1f1a]'}`}>{msg.text}</p>;
}
