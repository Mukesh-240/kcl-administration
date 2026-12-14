// Admin Panel gate, on the server: only an active owner gets in (fresh read of the Users tab on every request).
// Every API the panel calls checks the same thing again, so a hand-made request gets nowhere either.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/AdminShell.tsx';
import { LiveProvider } from '@/components/live.tsx';
import { ownerSession, sessionEmail } from '@/lib/auth.ts';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  if (!(await sessionEmail())) redirect('/login');
  if (!(await ownerSession())) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4">
        <div className="glass max-w-sm p-8 text-center">
          <h1 className="text-lg font-semibold">Admin Panel</h1>
          <p className="mt-2 text-sm text-mute">Only the owner can open the Admin Panel.</p>
          <Link href="/" className="mt-4 inline-block text-sm text-accent underline">Back to the dashboard</Link>
        </div>
      </main>
    );
  }
  // Owner only (checked above). Demo has no real sheet, so no link.
  const id = process.env.DEMO_MODE === 'true' ? '' : process.env.SHEET_ID ?? '';
  const sheetUrl = id ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit` : '';
  return <LiveProvider><AdminShell sheetUrl={sheetUrl}>{children}</AdminShell></LiveProvider>;
}
