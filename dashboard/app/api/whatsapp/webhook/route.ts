// Meta's WhatsApp webhook: delivery statuses (sent, delivered, read, failed) for messages we sent.
// In Meta: App → WhatsApp → Configuration → Callback URL = <site>/api/whatsapp/webhook, Verify token = the one saved in
// the Admin Panel, then subscribe to the "messages" field. Public by design; every POST must carry Meta's signature
// (HMAC-SHA256 with the app secret). Statuses go to Supabase wa_status; the sheet is never written from here.
import { webhookUpdates } from '@/lib/meta.ts';
import { appSecret, loadConfig, verifyToken, waStore } from '@/lib/whatsapp.ts';
import { createHash, timingSafeEqual } from 'node:crypto';

const same = (a: string, b: string) => {
  const h = (v: string) => createHash('sha256').update(v).digest();
  return !!a && !!b && timingSafeEqual(h(a), h(b));
};

/** Meta's one-time check when the callback URL is saved: echo the challenge if the verify token matches. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const c = await loadConfig().catch(() => null);
  if (q.get('hub.mode') !== 'subscribe' || !same(q.get('hub.verify_token') ?? '', verifyToken(c))) return new Response('Forbidden', { status: 403 });
  return new Response(q.get('hub.challenge') ?? '', { headers: { 'Content-Type': 'text/plain' } });
}

export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const r = webhookUpdates(raw, req.headers.get('x-hub-signature-256'), appSecret(await loadConfig()));
    if (r.code !== 200) return new Response(r.code === 401 ? 'Bad signature' : 'Bad body', { status: r.code });
    await waStore.putStatuses(r.updates);
    return new Response('ok');
  } catch (e) {
    console.error('[api/whatsapp/webhook]', e instanceof Error ? e.message : e);
    return new Response('error', { status: 500 }); // Meta retries later
  }
}
