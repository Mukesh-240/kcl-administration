'use client';
import { useState } from 'react';
import { input } from '@/components/ui.tsx';

export function LoginForm() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      window.location.assign('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {error && <p role="alert" className="rounded-md border-l-4 border-bad bg-[#ffeceb] px-3 py-2 text-sm text-[#5d1f1a]">{error}</p>}
      <label className="block text-sm font-medium">Email
        <input name="email" type="email" required autoComplete="username" className={`${input} mt-1`} />
      </label>
      <label className="block text-sm font-medium">Password
        <input name="password" type="password" required autoComplete="current-password" className={`${input} mt-1`} />
      </label>
      <button disabled={busy} className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1e47b0] disabled:opacity-60">
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="text-xs text-mute">5 wrong passwords lock the account for 15 minutes.</p>
    </form>
  );
}
