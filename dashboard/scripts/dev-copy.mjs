// Runs the dashboard locally against the COPY sheet with real data (not demo), without editing .env.local.
// Values set here win over .env.local (Next never overrides variables already in the environment).
// Google access: the impersonated service account from `gcloud auth application-default login`.
import { spawn } from 'node:child_process';

const COPY = '1WgMvALsMn_NYgIoPupEu5p_tRYI5dEa-J8wjLtRq5Uc';
const env = { ...process.env, SHEET_ID: COPY, DEMO_MODE: 'false', ALLOW_LIVE_SHEET: '', APP_URL: 'http://localhost:3200', CACHE_SECONDS: '5' };
console.log(`Dashboard on http://localhost:3200 against the COPY sheet ${COPY} (real data, not demo).`);
spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['next', 'dev', '-p', '3200'], { env, stdio: 'inherit', shell: process.platform === 'win32' })
  .on('exit', code => process.exit(code ?? 0));
