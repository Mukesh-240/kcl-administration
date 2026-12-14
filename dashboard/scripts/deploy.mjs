// Production deploy from this PC, then a read-only check of the live site. Stop `npm run dev` first (the build moves .next).
//   node scripts/deploy.mjs https://kcl-administration.netlify.app
// Why not plain `netlify deploy`: from the CLI the Next plugin puts the build folder back before the upload, so the raw
// .next goes up (no /_next/static, server files public). .netlify/static is the folder that must be published.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const site = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https:\/\//.test(site)) throw new Error('usage: node scripts/deploy.mjs https://<site>.netlify.app');
const run = cmd => execSync(cmd, { stdio: 'inherit' });

run('npx --yes netlify-cli build --context production');
if (!existsSync('.netlify/static/_next/static')) throw new Error('STOP: .netlify/static/_next/static is missing; nothing was deployed');
run('npx --yes netlify-cli deploy --prod --no-build --dir .netlify/static');

const html = await (await fetch(`${site}/login`)).text();
const assets = [...new Set(html.match(/\/_next\/static\/[^"'\\ )]+\.(?:css|js)/g) ?? [])];
const bad = [];
if (!assets.some(a => a.endsWith('.css'))) bad.push('the login page names no stylesheet');
for (const a of assets) if (!(await fetch(site + a)).ok) bad.push(`${a} does not load`);
for (const p of ['/required-server-files.json', '/standalone/server.js']) if ((await fetch(site + p)).ok) bad.push(`${p} is public`);
if ((await fetch(`${site}/api/data`)).status !== 401) bad.push('/api/data does not ask for a login');
if (bad.length) { console.error('FAILED:\n' + bad.join('\n') + '\nRoll back: Netlify → Deploys → previous deploy → Publish deploy.'); process.exit(1); }
console.log(`OK: ${assets.length} static files load, server files are not public, data needs a login.`);
