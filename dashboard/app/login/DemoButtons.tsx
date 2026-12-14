'use client';
import { postJSON } from '@/components/live.tsx';
import { ROLES } from '@/lib/schema.ts';

export function DemoButtons() {
  async function go(role: string) {
    await postJSON('/api/auth/demo', { role });
    window.location.assign('/');
  }
  return (
    <div className="flex gap-2">
      {ROLES.map(r => (
        <button key={r} onClick={() => void go(r)} className="flex-1 rounded-md bg-[#091e420f] px-3 py-2 text-sm font-medium capitalize transition hover:bg-accent-soft hover:text-accent">{r}</button>
      ))}
    </div>
  );
}
