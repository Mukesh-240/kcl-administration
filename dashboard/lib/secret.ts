// AES-256-GCM for the Meta token at rest. Key: WA_ENC_KEY, 32 random bytes as base64, set as a Netlify secret env var.
// Make one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function encKey(): Buffer {
  const k = Buffer.from(process.env.WA_ENC_KEY ?? '', 'base64');
  if (k.length !== 32) throw new Error('The site’s encryption key WA_ENC_KEY is not set. Add it to the site’s environment variables (32 random bytes, base64) and deploy again.');
  return k;
}

/** "v1.<iv>.<tag>.<ciphertext>", all base64. */
export function seal(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', encKey(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}

/** Throws if the value was changed or sealed with another key. */
export function unseal(sealed: string): string {
  const [v, iv, tag, body] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || body === undefined) throw new Error('Stored token is not readable');
  const d = createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
}
