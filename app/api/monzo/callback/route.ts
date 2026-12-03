import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { bankConnections } from '@/lib/db/schema';
import { whoami } from '@/lib/monzo/client';

/**
 * Exchanges the OAuth code for tokens and saves a real bank_connections row.
 * Does not test data access here — Monzo doesn't grant full account access
 * until the user taps the phone confirmation notification, which takes a
 * moment to arrive, so testing in this same request races that and always
 * fails. The settings page checks/re-checks access itself, on demand.
 */
export async function GET(req: NextRequest) {
  const userId = await requireUserId();

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const error = req.nextUrl.searchParams.get('error');

  if (error) {
    return NextResponse.json({ step: 'authorize', error }, { status: 400 });
  }

  const cookieStore = await cookies();
  const savedState = cookieStore.get('monzo_oauth_state')?.value;
  cookieStore.delete('monzo_oauth_state');

  if (!code) {
    return NextResponse.json({ step: 'authorize', error: 'Missing code from Monzo redirect.' }, { status: 400 });
  }
  if (!state || !savedState || state !== savedState) {
    return NextResponse.json(
      { step: 'authorize', error: 'State mismatch (possible CSRF, or the cookie expired). Try connecting again.' },
      { status: 400 },
    );
  }

  const clientId = process.env.MONZO_CLIENT_ID;
  const clientSecret = process.env.MONZO_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.json(
      { step: 'config', error: 'Missing MONZO_CLIENT_ID / MONZO_CLIENT_SECRET in .env.local.' },
      { status: 500 },
    );
  }

  const baseUrl = process.env.AUTH_URL ?? 'http://localhost:3000';
  const redirectUri = `${baseUrl}/api/monzo/callback`;

  const tokenRes = await fetch('https://api.monzo.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
  });
  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok) {
    return NextResponse.json({ step: 'token exchange', status: tokenRes.status, body: tokenJson }, { status: 502 });
  }

  const accessToken = tokenJson.access_token as string;
  const refreshToken = tokenJson.refresh_token as string | undefined;
  const expiresIn = tokenJson.expires_in as number;

  if (!refreshToken) {
    return NextResponse.json(
      {
        step: 'token exchange',
        error:
          'No refresh token was issued — the OAuth client is probably set to "Confidential" incorrectly, or was created as Public. Check the client type at developers.monzo.com.',
      },
      { status: 502 },
    );
  }

  const monzoUserId = await whoami(accessToken);
  if (!monzoUserId) {
    return NextResponse.json(
      { step: 'whoami', error: 'Could not confirm the Monzo user id for this token.' },
      { status: 502 },
    );
  }

  await db.insert(bankConnections).values({
    userId,
    accessToken,
    refreshToken,
    accessTokenExpiresAt: new Date(Date.now() + expiresIn * 1000),
    monzoUserId,
    status: 'active',
  });

  return NextResponse.redirect(new URL('/settings/monzo', baseUrl));
}
