'use client';
// App frame. Desktop: top bar + left sidebar (Jira layout). Mobile: top bar + bottom tabs. Pages render once /api/data has answered.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ArrowClockwise, ListChecks, WarningCircle, Briefcase, CalendarCheck, ChatCircleText, CloudCheck, Database, GearSix, SignOut, SquaresFour, Star, Timer, UsersThree, type Icon } from '@phosphor-icons/react';
import { ROLES } from '@/lib/schema.ts';
import { postJSON, useLive } from './live.tsx';
import { Avatar, Logo } from './ui.tsx';

export type NavItem = { href: string; label: string; icon: Icon; roles?: string[] };
export type NavGroup = { title: string; items: NavItem[] };
const GROUPS: NavGroup[] = [
  { title: 'Dashboard', items: [{ href: '/', label: 'Overview', icon: SquaresFour }] },
  { title: 'Operations', items: [
    { href: '/log', label: 'Daily log', icon: CalendarCheck },
    { href: '/upcoming', label: 'Upcoming', icon: Timer },
    { href: '/other-work', label: 'Other work', icon: Briefcase },
    { href: '/messages', label: 'Messages', icon: ChatCircleText },
  ] },
  { title: 'Team', items: [
    { href: '/employees', label: 'People', icon: UsersThree },
    { href: '/checklists', label: 'Checklists', icon: ListChecks, roles: ['owner', 'md'] },
    { href: '/attention', label: 'Needs attention', icon: WarningCircle, roles: ['owner', 'md'] },
    { href: '/feedback', label: 'Feedback', icon: Star, roles: ['owner', 'md'] },
  ] },
  { title: 'Administration', items: [
    { href: '/data', label: 'All data', icon: Database, roles: ['owner', 'md'] },
    { href: '/admin', label: 'Admin Panel', icon: GearSix, roles: ['owner'] },
  ] },
];

function Skeleton() {
  return (
    <div className="space-y-4">
      <div className="skeleton h-8 w-48 rounded" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <div key={i} className="skeleton h-28 rounded-md" />)}</div>
      <div className="skeleton h-64 rounded-md" />
    </div>
  );
}

/** The app frame. `nav` and `area` let the Admin Panel use the same frame with its own menu. */
export function Shell({ children, nav = GROUPS, area }: { children: ReactNode; nav?: NavGroup[]; area?: string }) {
  const { payload, error, loading, refresh } = useLive();
  const path = usePathname();
  const role = payload?.user.role;
  const allowed = (n: NavItem) => !n.roles || (!!role && n.roles.includes(role));
  const groups = nav.map(g => ({ ...g, items: g.items.filter(allowed) })).filter(g => g.items.length);
  const items = groups.flatMap(g => g.items);
  const on = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));

  async function signOut() {
    await postJSON('/api/auth/logout', {}).catch(() => {});
    window.location.assign('/login');
  }
  async function switchRole(r: string) {
    await postJSON('/api/auth/demo', { role: r });
    await refresh();
  }

  const status = (
    <div className="flex items-center gap-1.5 text-xs text-mute">
      <span className={`h-2 w-2 rounded-full ${error ? 'bg-bad' : 'bg-good'}`} />
      <span aria-live="polite" className="tabular-nums">{loading ? 'Syncing…' : payload ? `Updated ${payload.fetchedAt.slice(11, 16)} IST` : ''}</span>
      <button onClick={() => void refresh()} disabled={loading} aria-label="Refresh now"
        className={`rounded p-1 hover:bg-hover hover:text-ink ${loading ? 'animate-spin' : ''}`}><ArrowClockwise size={14} weight="bold" aria-hidden /></button>
    </div>
  );

  return (
    <div className="min-h-dvh">
      {/* Top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-card px-4">
        <Link href="/" className="flex items-center gap-2.5"><Logo /><span className="leading-tight"><span className="block text-[15px] font-semibold tracking-[-0.01em] text-ink">KCL Management</span><span className="hidden text-[11px] text-mute sm:block">Khemka · KCL Limited</span></span></Link>
        {area && <span className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-semibold text-white">{area}</span>}
        {payload?.demo && !area && (
          <label className="ml-2 hidden items-center gap-2 text-xs sm:flex">
            <span className="rounded-full border border-line px-2 py-0.5 font-medium text-mute">Demo</span>
            <span className="text-mute">View as</span>
            <select aria-label="View as role" value={role} onChange={e => void switchRole(e.target.value)} className="h-7 rounded-md border border-line px-1.5 capitalize">
              {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden sm:block">{status}</span>
          {payload && (
            <div className="flex items-center gap-2">
              <div className="hidden text-right leading-tight md:block"><div className="max-w-48 truncate text-xs font-medium">{payload.user.email}</div><div className="text-[11px] capitalize text-mute">{role}</div></div>
              <Avatar name={payload.user.email} size={30} />
            </div>
          )}
          <button onClick={signOut} aria-label="Sign out" title="Sign out" className="rounded p-1.5 text-mute hover:bg-hover hover:text-ink"><SignOut size={18} aria-hidden /></button>
        </div>
      </header>

      {/* Desktop sidebar */}
      <aside className="fixed bottom-0 left-0 top-14 hidden w-60 flex-col border-r border-line bg-card2 px-3 py-4 lg:flex">
        <nav className="space-y-5">
          {groups.map(g => (
            <div key={g.title}>
              <div className="px-2.5 pb-1.5 text-[11px] font-medium text-mute">{g.title}</div>
              <div className="space-y-0.5">
                {g.items.map(n => {
                  const active = on(n.href), I = n.icon;
                  return (
                    <Link key={n.href} href={n.href} {...(n.href.startsWith('https://') ? { target: '_blank', rel: 'noopener noreferrer' } : {})} aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors ${active ? 'bg-card text-ink shadow-[0_1px_2px_rgb(0_0_0/0.06)] ring-1 ring-line' : 'text-[#52525b] hover:bg-hover hover:text-ink'}`}>
                      <I size={18} weight={active ? 'duotone' : 'regular'} className={active ? 'text-accent' : ''} aria-hidden />{n.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="mt-auto flex items-start gap-2.5 rounded-lg border border-line bg-card p-3">
          <CloudCheck size={20} weight="duotone" className="mt-px shrink-0 text-good" aria-hidden />
          <p className="text-[11px] leading-relaxed text-mute"><span className="block text-xs font-medium text-ink">Google Sheets connected</span>Syncs every 30 seconds.</p>
        </div>
      </aside>

      <div className="lg:pl-60">
        {/* Mobile status strip */}
        <div className="flex items-center justify-between gap-2 border-b border-line bg-card px-4 py-1.5 sm:hidden">
          {status}
          {payload?.demo && (
            <select aria-label="View as role" value={role} onChange={e => void switchRole(e.target.value)} className="h-7 rounded-md border border-line px-1.5 text-xs capitalize">
              {ROLES.map(r => <option key={r} value={r}>Demo: {r}</option>)}
            </select>
          )}
        </div>
        {error && (
          <div role="alert" className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
            <div className="flex items-start gap-2 rounded-md border-l-4 border-bad bg-[#ffeceb] px-3 py-2 text-sm text-[#5d1f1a]">
              {payload ? `Couldn't refresh: ${error}. Showing data from ${payload.fetchedAt.slice(11, 16)} IST.` : error}
            </div>
          </div>
        )}
        <main className="mx-auto max-w-7xl px-4 pb-24 pt-5 sm:px-6 lg:pb-10">{payload ? children : !error && <Skeleton />}</main>
      </div>

      {/* Mobile bottom tabs */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="flex overflow-x-auto">
          {items.map(n => {
            const active = on(n.href), I = n.icon;
            return (
              <Link key={n.href} href={n.href} {...(n.href.startsWith('https://') ? { target: '_blank', rel: 'noopener noreferrer' } : {})} aria-current={active ? 'page' : undefined}
                className={`flex min-w-[64px] flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${active ? 'text-ink' : 'text-mute'}`}>
                <I size={22} weight={active ? 'duotone' : 'regular'} className={active ? 'text-accent' : ''} aria-hidden />{n.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
