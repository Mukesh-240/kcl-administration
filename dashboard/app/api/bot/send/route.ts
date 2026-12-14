// The bot's send path. kcl_bot.gs posts here with "Authorization: Bearer <BOT_SECRET>":
//   { ping: true }                       hourly, so the owner's panel knows the path works (and Go live can unlock)
//   { to, kind, template, params }       one WhatsApp template message; the reply carries Meta's message ID (wamid)
// The checks and the send are in botSend (lib/waActions.ts), tested end to end against a fake Meta.
import { store } from '@/lib/store.ts';
import { botSend } from '@/lib/waActions.ts';
import { botAuthorized, loadConfig, markBotSeen, meta } from '@/lib/whatsapp.ts';

const reply = (status: string, code = 200, wamid = '') => Response.json(wamid ? { status, wamid } : { status }, { status: code });

export async function POST(req: Request) {
  if (!botAuthorized(req.headers.get('authorization'))) return reply('unauthorized', 401);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    if (b.ping === true) {
      await markBotSeen();
      return reply('ok');
    }
    const r = await botSend(b, await store.readAll(), await loadConfig(), meta);
    return reply(r.status, r.code, r.wamid);
  } catch (e) {
    console.error('[api/bot/send]', e instanceof Error ? e.message : e);
    return reply('failed: server error', 502);
  }
}
