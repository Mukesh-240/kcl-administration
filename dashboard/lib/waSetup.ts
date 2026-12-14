// WhatsApp setup as numbered steps, each done or not, with what to do next in plain words. Pure: the server sends the
// facts (GET /api/admin/whatsapp?part=status → setup), the page adds Meta's template statuses and calls setupSteps().
import type { Kind } from './reminders.ts';

export type SetupFacts = {
  db_problem: string;        // '' when the WhatsApp tables answer
  enc_key_ok: boolean;       // WA_ENC_KEY is set on the site (needed to store the token)
  bot_secret_set: boolean;   // BOT_SECRET is set on the site (the script uses the same one)
  site_url: string;          // the site's own address (APP_URL)
  delivery_updates: number;  // statuses Meta has sent to the webhook
};
export type SetupInput = SetupFacts & {
  configured: boolean; phone_id: string; waba_id: string; tested_at: string; saved_at: string;
  app_secret_hint: string; verify_token_hint: string; bot_seen_at: string; live: boolean; demo: boolean;
  /** Chosen template per message kind and its status at Meta; null = not loaded (no connection yet). */
  templates: { kind: Kind; name: string; status: string }[] | null;
};
export type Step = { n: number; key: string; title: string; done: boolean; todo: string };

export const BOT_FRESH_MS = 2 * 60 * 60 * 1000; // the bot reports hourly; two missed reports = its timers are not running
export const isPublic = (url: string) => /^https:\/\//.test(url) && !/\/\/(localhost|127\.|\[::1\]|[^/]*\.localhost)/.test(url);

export function setupSteps(x: SetupInput, now = Date.now()): Step[] {
  const site = x.site_url.replace(/\/$/, '');
  const seen = x.bot_seen_at ? Date.parse(x.bot_seen_at) : 0;
  const fresh = !!seen && now - seen <= BOT_FRESH_MS;
  const notApproved = (x.templates ?? []).filter(t => t.status !== 'APPROVED');
  const steps: Omit<Step, 'n'>[] = [
    { key: 'db', title: 'Database tables', done: !x.db_problem, todo: x.db_problem },
    { key: 'keys', title: 'Token and IDs', done: x.configured && !!x.phone_id && !!x.waba_id,
      todo: !x.enc_key_ok && !x.demo
        ? 'The site’s encryption key is missing. Add WA_ENC_KEY (32 random bytes, base64) to the site’s environment variables and deploy again; then paste the token here.'
        : 'Paste the access token, phone number ID and WhatsApp Business Account ID from Meta below, and save.' },
    { key: 'test', title: 'Connection test', done: !!x.tested_at && x.tested_at >= x.saved_at,
      todo: x.configured ? 'Send a test to your own WhatsApp number below. It is done when Meta accepts it.' : 'Do step 2 first.' },
    { key: 'templates', title: 'Templates approved', done: !!x.templates && !notApproved.length,
      todo: !x.templates ? 'Do step 2 first: templates are read from Meta.'
        : `Not approved yet: ${notApproved.map(t => `${t.kind} (${t.name}: ${t.status ? t.status.toLowerCase() : 'not at Meta'})`).join(', ')}. Pick or submit them on Templates.` },
    { key: 'site', title: 'Site deployed', done: x.demo || isPublic(site),
      todo: `The site runs at ${site || 'an unknown address'}, which Meta and the script cannot reach. Deploy it to Netlify; its address must start with https://.` },
    { key: 'webhook', title: 'Webhook', done: x.delivery_updates > 0 && !!x.app_secret_hint && !!x.verify_token_hint,
      todo: !x.app_secret_hint || !x.verify_token_hint ? 'Save the app secret and a webhook verify token in step 2.'
        : 'In Meta: your app → WhatsApp → Configuration → Webhook. Paste the address below and the verify token, then subscribe to “messages”. It is done when Meta sends its first delivery update (send a test after connecting).' },
    { key: 'script', title: 'Script connected', done: x.demo || !!seen,
      todo: !x.bot_secret_set ? 'The site has no BOT_SECRET. Add a long random BOT_SECRET to the site’s environment variables and deploy again.'
        : `In the bot’s Apps Script → Project settings → Script properties add BOT_URL = ${site}/api/bot/send and BOT_SECRET = the same text as on the site. Then run plan() once; it is done when the site hears from the script.` },
    { key: 'timers', title: 'Timers', done: x.demo || fresh,
      todo: seen ? `The script last reported ${new Date(seen).toISOString().slice(0, 16).replace('T', ' ')} UTC: its hourly timer is not running. Run setup() again in the bot’s Apps Script.`
        : 'Run setup() once in the bot’s Apps Script (Google asks for permission). It adds the hourly planner, the 5-minute check and the form trigger.' },
    { key: 'live', title: 'Dry run off', done: x.live, todo: 'When steps 1–8 are done, press Go live below. Until then messages are logged, not sent.' },
  ];
  return steps.map((s, i) => ({ ...s, n: i + 1, todo: s.done ? '' : s.todo }));
}

/** Supabase problems in plain words, with what to do. Never the raw error. */
export function plainDbError(status: number | 'config' | 'network', code = ''): string {
  if (status === 'config') return 'The site has no database settings. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to the site’s environment variables and deploy again.';
  if (status === 'network' || status >= 500) return 'The database did not answer. Try again in a minute. If it keeps failing, open Supabase: a free project pauses after a week without use and needs “Restore”.';
  if (status === 401 || status === 403) return 'The database refused the site’s key. Check SUPABASE_SERVICE_ROLE_KEY in the site’s environment variables.';
  if (status === 404 || code === 'PGRST205' || code === '42P01') return 'The WhatsApp tables are not in the database yet. Run supabase/whatsapp.sql once in Supabase → SQL editor (safe to run again), then reload this page.';
  if (code === 'PGRST204' || code === '42703' || status === 400) return 'The WhatsApp tables are from an older version. Run supabase/whatsapp.sql again in Supabase → SQL editor (safe to run again), then reload this page.';
  return `The database answered with an error (HTTP ${status}). Run supabase/whatsapp.sql in Supabase → SQL editor, then reload this page.`;
}
