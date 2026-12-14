'use client';
// One poller for the whole app: GET /api/data every 30 s (skipped while the tab is hidden).
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Snapshot, User } from '@/lib/schema.ts';

export const REFRESH_MS = 30_000;
export type Payload = { user: User; data: Snapshot; fetchedAt: string; demo: boolean };
type Live = { payload: Payload | null; error: string; loading: boolean; refresh: () => Promise<void> };

const Ctx = createContext<Live | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/data', { cache: 'no-store' });
      const body = await res.json().catch(() => ({ error: `Server error (HTTP ${res.status})` }));
      if (res.status === 401) { window.location.assign('/login'); return; }
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setPayload(body);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const tick = () => { if (!document.hidden) void refresh(); };
    tick();
    const id = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [refresh]);

  return <Ctx.Provider value={{ payload, error, loading, refresh }}>{children}</Ctx.Provider>;
}

export function useLive(): Live {
  const c = useContext(Ctx);
  if (!c) throw new Error('useLive must be used inside LiveProvider');
  return c;
}

/** For pages: the Shell only renders them once data exists. */
export function useData(): Payload & { refresh: () => Promise<void> } {
  const { payload, refresh } = useLive();
  if (!payload) throw new Error('No data yet');
  return { ...payload, refresh };
}

export async function postJSON(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j;
}

/** Owner action: POST /api/admin, refresh, and report. `act` resolves true on success. */
export function useAct() {
  const { refresh } = useLive();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = useCallback(async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setMsg(null);
    try { await postJSON('/api/admin', body); await refresh(); setMsg({ ok: true, text: done }); return true; }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' }); return false; }
    finally { setBusy(false); }
  }, [refresh]);
  return { busy, msg, act };
}
