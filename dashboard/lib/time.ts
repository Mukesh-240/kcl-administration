// All dates are Asia/Kolkata wall-clock strings: "yyyy-MM-dd" and "yyyy-MM-dd HH:mm:ss".
export const TZ = 'Asia/Kolkata';

const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

/** "yyyy-MM-dd HH:mm:ss" in IST. */
export function nowIST(d = new Date()): string {
  return fmt.format(d).replace('T', ' ');
}

export function todayIST(d = new Date()): string {
  return nowIST(d).slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const t = new Date(date + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Sheets serial (days since 1899-12-30, in the sheet's own timezone) -> wall-clock string. */
export function serialToString(serial: number): string {
  const d = new Date(Math.round((serial - 25569) * 86400000));
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** Normalise a date cell to "yyyy-MM-dd[ HH:mm:ss]". Unknown formats are returned unchanged. */
export function normDate(v: unknown): string {
  if (typeof v === 'number') return v < 1 ? normTime(v) : serialToString(v).replace(/ 00:00:00$/, '');
  const s = String(v ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.replace('T', ' ').slice(0, 19);
  // ponytail: text dates are read as dd/MM/yyyy (Indian locale). Real Sheets dates arrive as serials and skip this.
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return s;
  const day = `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  return m[4] ? `${day} ${pad(+m[4])}:${m[5]}:${m[6] ?? '00'}` : day;
}

/** Normalise a time-of-day cell (fraction of a day, "9:30", "9:30 PM") to "HH:mm". */
export function normTime(v: unknown): string {
  if (typeof v === 'number') {
    const mins = Math.round((v % 1) * 1440);
    return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
  }
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i);
  if (!m) return s;
  let h = +m[1];
  const ap = m[3]?.[0].toLowerCase();
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  return `${pad(h)}:${m[2]}`;
}

/** Minutes since midnight for "HH:mm", or null. */
export function toMinutes(hhmm: string): number | null {
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  return m ? +m[1] * 60 + +m[2] : null;
}

// Used only when a shift has no start time: then it is taken as 8 h ending at the deadline.
export const SHIFT_MINUTES = 480;
const hm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

export type Shift = { date: string; start: string; left: number };

/**
 * The shift that `at` ("yyyy-MM-dd HH:mm[:ss]", IST) belongs to. A shift is dated the day it STARTED and owns the
 * 24 h from its start, so a submission is late until the employee's next shift begins.
 * left = minutes until the deadline: >= 0 is on time, < 0 is after it. Null if deadline or time is unreadable.
 * `start` is the Shifts start time (General 09:00-17:30 is 8.5 h); blank means deadline minus 8 h.
 * Same rule as shiftOf() in apps-script/kcl_bot.gs; keep the two in step.
 */
export function shiftOf(deadline: string, at: string, start = ''): Shift | null {
  const end = toMinutes(normTime(deadline)), m = toMinutes(at.slice(11, 16));
  if (end === null || m === null) return null;
  const st = toMinutes(normTime(start)) ?? (end - SHIFT_MINUTES + 1440) % 1440;
  const len = (end - st + 1440) % 1440 || 1440;
  const date = m >= st ? at.slice(0, 10) : addDays(at.slice(0, 10), -1);
  return { date, start: `${date} ${hm(st)}`, left: len - ((m - st + 1440) % 1440) };
}
