-- WhatsApp settings for the dashboard. One row. The token is AES-256-GCM sealed by the server (key: WA_ENC_KEY on Netlify).
-- RLS on and no policies: the anon and authenticated roles can read nothing; only the server's service role key can.
-- Safe to run again.
create table if not exists public.wa_config (
  id            int primary key default 1 check (id = 1),
  phone_id      text not null,
  api_version   text not null,
  token_enc     text not null,
  token_hint    text not null,
  saved_at      text not null,
  tested_at     text,
  tested_to     text
);
alter table public.wa_config add column if not exists language      text not null default 'en';
alter table public.wa_config add column if not exists test_template text not null default '';
alter table public.wa_config add column if not exists bot_seen_at   text;
alter table public.wa_config enable row level security;
revoke all on public.wa_config from anon, authenticated;

-- Admin Panel: WABA ID, app secret and webhook verify token (both sealed like the token; only the last 4 are shown).
alter table public.wa_config add column if not exists waba_id           text not null default '';
alter table public.wa_config add column if not exists app_secret_enc    text not null default '';
alter table public.wa_config add column if not exists app_secret_hint   text not null default '';
alter table public.wa_config add column if not exists verify_token_enc  text not null default '';
alter table public.wa_config add column if not exists verify_token_hint text not null default '';

-- Delivery statuses from Meta's webhook, keyed by Meta's message ID (the Messages tab's wamid column).
create table if not exists public.wa_status (
  wamid  text primary key,
  status text not null,          -- sent, delivered, read or failed (the furthest one received)
  at     text not null,          -- ISO time of that status
  error  text not null default '' -- plain-words reason when failed
);
create index if not exists wa_status_at on public.wa_status (at desc);
alter table public.wa_status enable row level security;
revoke all on public.wa_status from anon, authenticated;
