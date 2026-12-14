'use client';
// The Admin Panel's frame: the dashboard's Shell with its own menu. Everything that changes the system lives here.
import type { ReactNode } from 'react';
import { ArrowLeft, Article, BellRinging, CalendarX, ChatCircleText, ClockCounterClockwise, ClipboardText, Clock, FileXls, GearSix, Key, ListChecks, PaperPlaneTilt, Table, UserCircleGear, UsersThree } from '@phosphor-icons/react';
import { Shell, type NavGroup } from '@/components/Shell.tsx';
import { DialogHost } from '@/components/dialog.tsx';

const NAV: NavGroup[] = [
  { title: 'Team', items: [
    { href: '/admin/people', label: 'People & roles', icon: UsersThree },
    { href: '/admin/managers', label: 'Managers', icon: UserCircleGear },
    { href: '/admin/checklists', label: 'Checklists', icon: ListChecks },
  ] },
  { title: 'Schedule', items: [
    { href: '/admin/shifts', label: 'Shifts', icon: Clock },
    { href: '/admin/holidays', label: 'Holidays', icon: CalendarX },
  ] },
  { title: 'Records', items: [
    { href: '/admin/records', label: 'Records', icon: ClipboardText },
    { href: '/admin/excel', label: 'Excel', icon: FileXls },
  ] },
  { title: 'WhatsApp', items: [
    { href: '/admin/whatsapp', label: 'Connection', icon: ChatCircleText },
    { href: '/admin/templates', label: 'Templates', icon: Article },
    { href: '/admin/send-log', label: 'Send log', icon: PaperPlaneTilt },
  ] },
  { title: 'Messages', items: [{ href: '/admin/reminders', label: 'Reminders', icon: BellRinging }] },
  { title: 'Access', items: [
    { href: '/admin/logins', label: 'Logins', icon: Key },
    { href: '/admin/settings', label: 'Settings', icon: GearSix },
    { href: '/admin/audit', label: 'Audit log', icon: ClockCounterClockwise },
  ] },
  { title: 'Dashboard', items: [{ href: '/', label: 'Back to dashboard', icon: ArrowLeft }] },
];

/** sheetUrl comes from the server layout, which lets only the owner in. The owner is a Viewer on the sheet. */
export function AdminShell({ children, sheetUrl }: { children: ReactNode; sheetUrl: string }) {
  const nav = sheetUrl
    ? NAV.map(g => (g.title === 'Records' ? { ...g, items: [...g.items, { href: sheetUrl, label: 'Open Google Sheet', icon: Table }] } : g))
    : NAV;
  return <Shell nav={nav} area="Admin Panel">{children}<DialogHost /></Shell>;
}
