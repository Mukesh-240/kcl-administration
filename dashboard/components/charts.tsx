'use client';
// Charts. Rules: thin marks, status colours only mean status, every plot has hover, one y-axis per chart.
import { useRef, useState, type ReactNode } from 'react';
import type { DayCounts } from '@/lib/metrics.ts';

type Pt = [number, number];
export type Part = { label: string; value: number; color: string };

export const shortDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const tip = 'pointer-events-none whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs text-white shadow-lg';
const clamp = (v: number) => Math.max(0, Math.min(100, v));

/** Smooth path through points (Catmull-Rom as cubic Béziers), control points clamped so the curve never leaves the plot. */
function smooth(p: Pt[]): string {
  if (!p.length) return '';
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], e = p[i + 2] ?? c, t = 0.18;
    d += ` C${b[0] + (c[0] - a[0]) * t},${clamp(b[1] + (c[1] - a[1]) * t)} ${c[0] - (e[0] - b[0]) * t},${clamp(c[1] - (e[1] - b[1]) * t)} ${c[0]},${c[1]}`;
  }
  return d;
}

/** Splits a series at missing days so gaps stay gaps instead of being drawn as zero. */
function runs(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): Pt[][] {
  const out: Pt[][] = [[]];
  values.forEach((v, i) => (v === null ? out.push([]) : out.at(-1)!.push([x(i), y(v)])));
  return out.filter(r => r.length);
}

const area = (r: Pt[]) => `${smooth(r)} L${r.at(-1)![0]},100 L${r[0][0]},100 Z`;

/** Tiny trend line for a KPI tile; the last value gets a dot. */
export function Sparkline({ values, color, label }: { values: (number | null)[]; color: string; label: string }) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return null;
  const lo = Math.min(...nums), span = Math.max(...nums) - lo || 1;
  const x = (i: number) => (i / (values.length - 1)) * 100, y = (v: number) => 88 - ((v - lo) / span) * 76;
  const lastI = values.findLastIndex(v => v !== null);
  return (
    <div className="relative h-10 w-full" role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        {runs(values, x, y).map((r, i) => (
          <g key={i}>
            <path d={area(r)} fill={color} fillOpacity="0.1" />
            <path d={smooth(r)} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          </g>
        ))}
      </svg>
      <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card" style={{ left: `${x(lastI)}%`, top: `${y(values[lastI]!)}%`, background: color }} />
    </div>
  );
}

/** Donut with 2px gaps between parts; hovering a part shows it in the middle. */
export function Donut({ parts, center, sub, size = 168 }: { parts: Part[]; center: ReactNode; sub: string; size?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 42, C = 2 * Math.PI * r, live = parts.filter(p => p.value).length, gap = live > 1 ? 1.4 : 0;
  let at = 0;
  const h = hover === null ? null : parts[hover];
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} onMouseLeave={() => setHover(null)}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img"
        aria-label={parts.map(p => `${p.label} ${p.value}`).join(', ')}>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--color-hover)" strokeWidth="9" />
        {total > 0 && parts.map((p, i) => {
          const len = (p.value / total) * C, off = at;
          at += len;
          if (!p.value) return null;
          return (
            <circle key={p.label} cx="50" cy="50" r={r} fill="none" stroke={p.color} strokeWidth={hover === i ? 11 : 9}
              strokeDasharray={`${Math.max(0.01, len - gap)} ${C}`} strokeDashoffset={-off}
              className="cursor-pointer transition-[stroke-width,opacity] duration-150" opacity={hover !== null && hover !== i ? 0.35 : 1}
              onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-[28px] font-semibold leading-none tracking-[-0.02em] tabular-nums">{h ? h.value : center}</div>
          <div className="mt-1.5 text-xs text-mute first-letter:uppercase">{h ? h.label : sub}</div>
        </div>
      </div>
    </div>
  );
}

/** One horizontal bar split into parts with 2px gaps (used per shift). */
export function SplitBar({ parts }: { parts: Part[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <div className="h-2 rounded-full bg-hover" />;
  return (
    <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
      {parts.filter(p => p.value).map(p => (
        <span key={p.label} title={`${p.label}: ${p.value}`} className="h-full origin-left animate-grow-x first:rounded-l-full last:rounded-r-full"
          style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute">
      {items.map(s => (
        <span key={s.label} className="flex items-center gap-1.5">
          {s.dashed ? <i className="w-3 border-t-2 border-dashed" style={{ borderColor: s.color }} /> : <i className="h-2 w-2 rounded-full" style={{ background: s.color }} />}
          {s.label}
        </span>
      ))}
    </div>
  );
}

/** Daily on-time rate (smoothed) with a dashed 7-day average; crosshair tooltip shows both. */
export function OnTimeTrend({ days }: { days: DayCounts[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const rate = days.map(d => { const n = d.onTime + d.late + d.notSubmitted; return n ? (d.onTime / n) * 100 : null; });
  const avg7 = rate.map((_, i) => {
    const w = rate.slice(Math.max(0, i - 6), i + 1).filter((v): v is number => v !== null);
    return w.length ? w.reduce((s, v) => s + v, 0) / w.length : null;
  });
  const x = (i: number) => (i / (days.length - 1)) * 100, y = (v: number) => 100 - v;
  const known = rate.filter((v): v is number => v !== null);
  const avg = known.length ? Math.round(known.reduce((s, v) => s + v, 0) / known.length) : null;
  const last = avg7.findLast(v => v !== null);

  function move(e: React.PointerEvent) {
    const r = box.current!.getBoundingClientRect();
    setHover(Math.max(0, Math.min(days.length - 1, Math.round(((e.clientX - r.left) / r.width) * (days.length - 1)))));
  }
  const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v)}%`);
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="flex gap-8">
          <div><div className="text-[13px] text-mute">30-day average</div><div className="mt-1 text-2xl font-semibold tracking-[-0.02em] tabular-nums">{pct(avg)}</div></div>
          <div><div className="text-[13px] text-mute">Last 7 days</div><div className="mt-1 text-2xl font-semibold tracking-[-0.02em] tabular-nums">{pct(last ?? null)}</div></div>
        </div>
        <Legend items={[{ label: 'Daily', color: 'var(--color-accent)' }, { label: '7-day average', color: 'var(--color-ink)', dashed: true }]} />
      </div>
      <div ref={box} className="relative ml-9 h-48 touch-none" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
        {[0, 25, 50, 75, 100].map(g => (
          <div key={g} className={`absolute inset-x-0 border-t ${g ? 'border-dashed border-line' : 'border-line'}`} style={{ top: `${100 - g}%` }}>
            <span className="absolute -left-9 -top-2 w-7 text-right text-[11px] tabular-nums text-mute">{g}%</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label={`On-time rate per day, 30-day average ${pct(avg)}`}>
          <defs>
            <linearGradient id="ontime-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.16" />
              <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {runs(rate, x, y).map((r, i) => (
            <g key={i}>
              <path d={area(r)} fill="url(#ontime-fill)" />
              <path d={smooth(r)} fill="none" stroke="var(--color-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
            </g>
          ))}
          {runs(avg7, x, y).map((r, i) => (
            <path key={i} d={smooth(r)} fill="none" stroke="var(--color-ink)" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {hover !== null && (
          <>
            <div className="pointer-events-none absolute inset-y-0 w-px bg-ink/20" style={{ left: `${x(hover)}%` }} />
            {rate[hover] !== null && <div className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-card" style={{ left: `${x(hover)}%`, top: `${y(rate[hover]!)}%` }} />}
            <div className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full" style={{ left: `${Math.min(82, Math.max(18, x(hover)))}%` }}>
              <div className={tip}>
                <div className="mb-0.5 text-white/60">{shortDate(days[hover].date)}</div>
                <div>Daily <b className="tabular-nums">{rate[hover] === null ? 'no data' : pct(rate[hover])}</b> · 7-day <b className="tabular-nums">{pct(avg7[hover])}</b></div>
              </div>
            </div>
          </>
        )}
      </div>
      <div className="ml-9 mt-2 flex justify-between text-[11px] text-mute"><span>{shortDate(days[0].date)}</span><span>{shortDate(days[Math.floor(days.length / 2)].date)}</span><span>Today</span></div>
    </div>
  );
}

const SERIES = [
  { k: 'onTime', label: 'On time', color: 'var(--color-good)' },
  { k: 'late', label: 'Late', color: 'var(--color-warn)' },
  { k: 'notSubmitted', label: 'Not submitted', color: 'var(--color-bad)' },
] as const;

/** Stacked daily bars (on time / late / not submitted) with a per-day tooltip. */
export function DailyBars({ days }: { days: DayCounts[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(d => d.onTime + d.late + d.notSubmitted));
  const h = hover === null ? null : days[hover];
  return (
    <div>
      <div className="mb-4"><Legend items={[...SERIES]} /></div>
      <div className="relative ml-6">
        {[0.5, 1].map(g => (
          <div key={g} className="absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${g * 100}%` }}>
            <span className="absolute -left-6 -top-2 w-5 text-right text-[11px] tabular-nums text-mute">{Math.round(max * g)}</span>
          </div>
        ))}
        <div className="relative flex h-44 items-end justify-between gap-[3px] border-b border-line sm:gap-1.5" onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => (
            <button key={d.date} type="button" aria-label={`${d.date}: ${d.onTime} on time, ${d.late} late, ${d.notSubmitted} not submitted`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}
              className={`flex h-full max-w-5 flex-1 flex-col-reverse gap-[2px] outline-none transition-opacity ${hover !== null && hover !== i ? 'opacity-40' : ''}`}>
              {SERIES.map((s, j) => d[s.k] > 0 && (
                <span key={s.k} className={`block w-full origin-bottom animate-grow-y ${SERIES.slice(j + 1).every(z => !d[z.k]) ? 'rounded-t-[4px]' : ''}`}
                  style={{ height: `${(d[s.k] / max) * 100}%`, background: s.color, animationDelay: `${i * 12}ms` }} />
              ))}
            </button>
          ))}
          {h && (
            <div className="absolute bottom-full z-10 mb-2 -translate-x-1/2" style={{ left: `${Math.min(85, Math.max(15, ((hover! + 0.5) / days.length) * 100))}%` }}>
              <div className={tip}>
                <div className="mb-1 font-medium">{shortDate(h.date)}</div>
                {SERIES.map(s => <div key={s.k} className="flex items-center gap-2 text-white/75"><i className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}<b className="ml-auto pl-4 tabular-nums text-white">{h[s.k]}</b></div>)}
                <div className="mt-1 border-t border-white/15 pt-1 text-white/75">Tasks done <b className="text-white">{h.pct === null ? '–' : `${h.pct}%`}</b></div>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="ml-6 mt-2 flex justify-between text-[11px] text-mute"><span>{shortDate(days[0].date)}</span><span>{shortDate(days[Math.floor(days.length / 2)].date)}</span><span>Today</span></div>
    </div>
  );
}

/** Average rating per day on a fixed 1–5 scale; empty days stay empty. Hover shows the day's average and count. */
export function RatingTrend({ days }: { days: { date: string; avg: number | null; n: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const h = hover === null ? null : days[hover];
  return (
    <div>
      <div className="relative ml-6">
        {[1, 2, 3, 4, 5].map(g => (
          <div key={g} className="absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${(g / 5) * 100}%` }}>
            <span className="absolute -left-6 -top-2 w-4 text-right text-[11px] tabular-nums text-mute">{g}</span>
          </div>
        ))}
        <div className="relative flex h-44 items-end justify-between gap-[3px] border-b border-line sm:gap-1.5" onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => (
            <button key={d.date} type="button" aria-label={`${d.date}: ${d.avg === null ? 'no ratings' : `average ${d.avg} from ${d.n}`}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}
              className={`flex h-full max-w-5 flex-1 items-end outline-none transition-opacity ${hover !== null && hover !== i ? 'opacity-40' : ''}`}>
              {d.avg !== null && <span className="block w-full origin-bottom animate-grow-y rounded-t-[4px] bg-accent" style={{ height: `${(d.avg / 5) * 100}%`, animationDelay: `${i * 12}ms` }} />}
            </button>
          ))}
          {h && (
            <div className="absolute bottom-full z-10 mb-2 -translate-x-1/2" style={{ left: `${Math.min(85, Math.max(15, ((hover! + 0.5) / days.length) * 100))}%` }}>
              <div className={tip}><span className="text-white/60">{shortDate(h.date)}</span> <b className="tabular-nums">{h.avg === null ? 'no ratings' : `${h.avg} / 5`}</b>{h.n ? <span className="text-white/60"> · {h.n} rating{h.n > 1 ? 's' : ''}</span> : null}</div>
            </div>
          )}
        </div>
      </div>
      <div className="ml-6 mt-2 flex justify-between text-[11px] text-mute"><span>{shortDate(days[0].date)}</span><span>{shortDate(days[Math.floor(days.length / 2)].date)}</span><span>Today</span></div>
    </div>
  );
}
