// Supabase Auth over REST (no SDK). Server-side only: the service role key never reaches the browser.
// Supabase only checks passwords; roles live in the sheet's Users tab.

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}
const base = () => env('SUPABASE_URL').replace(/\/$/, '') + '/auth/v1';

/** True if Supabase accepts this email + password. Wrong password -> false; outage -> throws. */
export async function checkPassword(email: string, password: string): Promise<boolean> {
  const res = await fetch(`${base()}/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env('SUPABASE_ANON_KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.ok) return true;
  if (res.status === 400 || res.status === 401 || res.status === 422) return false; // invalid_credentials etc.
  throw new Error(`Supabase sign-in failed (HTTP ${res.status})`);
}

async function admin<T>(path: string, method: string, body?: unknown): Promise<{ status: number; data: T }> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${base()}/admin${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

async function findUserId(email: string): Promise<string | null> {
  // ponytail: scans pages of 1000; fine for a few hundred staff accounts.
  for (let page = 1; page < 50; page++) {
    const { status, data } = await admin<{ users?: { id: string; email?: string }[] }>(`/users?page=${page}&per_page=1000`, 'GET');
    if (status !== 200) throw new Error(`Supabase user list failed (HTTP ${status})`);
    const users = data.users ?? [];
    const hit = users.find(u => (u.email ?? '').toLowerCase() === email);
    if (hit) return hit.id;
    if (users.length < 1000) return null;
  }
  return null;
}

/** Creates the account (email already confirmed) or, if it exists, sets its new password. */
export async function setPassword(email: string, password: string): Promise<'created' | 'updated'> {
  const e = email.trim().toLowerCase();
  const made = await admin('/users', 'POST', { email: e, password, email_confirm: true });
  if (made.status === 200 || made.status === 201) return 'created';
  if (made.status !== 422) throw new Error(`Supabase could not create ${e} (HTTP ${made.status})`);
  const id = await findUserId(e);
  if (!id) throw new Error(`Supabase says ${e} exists but it was not found`);
  const upd = await admin(`/users/${id}`, 'PUT', { password });
  if (upd.status !== 200) throw new Error(`Supabase could not update the password (HTTP ${upd.status})`);
  return 'updated';
}
