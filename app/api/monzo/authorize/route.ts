import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { cookies } from 'next/headers';
import { auth } from '@/auth';

export async function GET() {
  const baseUrl = process.env.AUTH_URL ?? 'http://localhost:3000';

  // Opened signed out (e.g. from a link outside the app), this used to 500.
  // Sign in first, then come straight back here.
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(
      new URL(`/sign-in?callbackUrl=${encodeURIComponent('/api/monzo/authorize')}`, baseUrl),
    );
  }

  const clientId = process.env.MONZO_CLIENT_ID;
  if (!clientId) {
    return new NextResponse(
      'Missing MONZO_CLIENT_ID in .env.local — create a Confidential client at developers.monzo.com first.',
      { status: 500 },
    );
  }

  const redirectUri = `${baseUrl}/api/monzo/callback`;
  const state = randomBytes(16).toString('hex');

  const authorizeUrl = new URL('https://auth.monzo.com/');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('state', state);

  const cookieStore = await cookies();
  cookieStore.set('monzo_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600,
    path: '/',
  });

  return NextResponse.redirect(authorizeUrl.toString());
}
