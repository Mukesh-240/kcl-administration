// Creates (or resets) the three demo logins in Supabase. Passwords come from env vars only, never from code.
// Run:  node --env-file=.env.local scripts/seed-users.ts
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SEED_OWNER_PASSWORD, SEED_MD_PASSWORD, SEED_MANAGER_PASSWORD.
// Roles are not stored here: they come from the Users tab (apps-script/Setup.gs seedTestData adds the 3 rows).
import { setPassword } from '../lib/supabase.ts';

const ACCOUNTS = [
  ['owner@kcl.test', 'SEED_OWNER_PASSWORD'],
  ['md@kcl.test', 'SEED_MD_PASSWORD'],
  ['manager@kcl.test', 'SEED_MANAGER_PASSWORD'],
] as const;

const missing = ACCOUNTS.filter(([, v]) => !process.env[v]).map(([, v]) => v);
if (missing.length) {
  console.error(`Set ${missing.join(', ')} first.`);
  process.exit(1);
}
for (const [email, v] of ACCOUNTS) console.log(email, await setPassword(email, process.env[v]!));
