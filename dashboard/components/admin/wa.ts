'use client';
// Client side of /api/admin/whatsapp: status (no secrets, only last-4 hints), Meta templates, delivery statuses.
import { useCallback, useEffect, useState } from 'react';
import type { Template } from '@/lib/meta.ts';
import type { Kind } from '@/lib/reminders.ts';
import type { Row } from '@/lib/schema.ts';
import type { SetupFacts } from '@/lib/waSetup.ts';
import type { StatusRow } from '@/lib/whatsapp.ts';
import { postJSON } from '@/components/live.tsx';

export type WaStatus = {
  configured: boolean; demo: boolean; mode: 'live' | 'dry_run'; paused: boolean; go_live_blocker: string; webhook_url: string;
  phone_id: string; waba_id: string; api_version: string; language: string; token_hint: string; app_secret_hint: string;
  verify_token_hint: string; saved_at: string; tested_at: string; tested_to: string; bot_seen_at: string; md_phone: string;
  chosen: Record<Kind, string>;
  setup: SetupFacts;
};

async function get<T>(part: string): Promise<T> {
  const res = await fetch(`/api/admin/whatsapp?part=${part}`, { cache: 'no-store' });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j as T;
}

/** Loads `part` on mount and whenever reload() is called. */
function usePart<T>(part: string, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(enabled);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => { setLoading(true); setTick(t => t + 1); }, []);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    get<T>(part).then(d => { if (live) { setData(d); setErr(''); } }, e => { if (live) setErr(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [part, tick, enabled]);
  return { data, err, loading, reload };
}

export const useWaStatus = () => usePart<WaStatus>('status');
export const useTemplates = (enabled = true) => usePart<{ templates: Template[]; language: string; synced_at: string }>('templates', enabled);
export const useStatuses = () => usePart<{ statuses: StatusRow[] }>('statuses');
export const waPost = (body: Record<string, unknown>) => postJSON('/api/admin/whatsapp', body);

/** Run an Admin Panel WhatsApp action and report it in plain words. */
export function useWaAct(after?: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = useCallback(async (body: Record<string, unknown>, done: string | ((r: Record<string, unknown>) => string)) => {
    setBusy(true); setMsg(null);
    try {
      const r = await waPost(body);
      setMsg({ ok: true, text: typeof done === 'string' ? done : done(r) });
      after?.();
      return r;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
      after?.();
      return null;
    } finally { setBusy(false); }
  }, [after]);
  return { busy, msg, act, setMsg };
}

export const QUALITY: Record<string, string> = { GREEN: 'High', YELLOW: 'Medium', RED: 'Low', UNKNOWN: 'Not rated yet' };
export const utc = (iso: string) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '');
/** One word for the row: Meta's latest status if the webhook sent one, else what the bot or server logged. */
export function finalStatus(r: Row, webhook?: { status: string; error: string }): { status: string; reason: string } {
  if (webhook) return { status: webhook.status, reason: webhook.error };
  const d = r.delivery_status ?? '';
  if (d.startsWith('failed')) return { status: 'failed', reason: d.replace(/^failed:\s*/, '') };
  return { status: d === 'accepted' ? 'sent' : d || 'unknown', reason: d === 'accepted' && r.wamid ? 'Waiting for Meta’s delivery update' : '' };
}

