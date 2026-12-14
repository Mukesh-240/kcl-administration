import { NextResponse } from 'next/server';
import { DEMO_ROLE_COOKIE, sameOrigin, SESSION_COOKIE } from '@/lib/auth.ts';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: 'Bad origin' }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete(DEMO_ROLE_COOKIE);
  return res;
}
