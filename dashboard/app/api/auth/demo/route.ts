// Demo mode only: pick which role to view the dummy data as.
import { NextResponse } from 'next/server';
import { cookieOpts, DEMO_ROLE_COOKIE, sameOrigin } from '@/lib/auth.ts';
import { ROLES, type Role } from '@/lib/schema.ts';
import { DEMO } from '@/lib/store.ts';

export async function POST(req: Request) {
  if (!DEMO) return Response.json({ error: 'Demo mode is off' }, { status: 404 });
  if (!sameOrigin(req)) return Response.json({ error: 'Bad origin' }, { status: 403 });
  const { role } = await req.json().catch(() => ({}));
  if (!ROLES.includes(role as Role)) return Response.json({ error: 'Unknown role' }, { status: 400 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(DEMO_ROLE_COOKIE, role, cookieOpts(24 * 3600));
  return res;
}
