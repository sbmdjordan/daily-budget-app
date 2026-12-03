import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * A pop-up's buttons act from the phone's background, where there may be no
 * signed-in session to lean on. So each notification carries its own token,
 * which grants exactly one thing: setting the category of one transaction for
 * one user, until it expires. It cannot read anything, and it cannot touch an
 * amount, account, date or any other row.
 *
 * Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256 of that).
 * Signed with AUTH_SECRET so there is no second secret to manage.
 */

const TTL_MS = 14 * 24 * 60 * 60 * 1000;

type Payload = { t: string; u: string; e: number };

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET is not set.');
  return s;
}

function sign(body: string, key: string): string {
  return createHmac('sha256', `review-token:${key}`).update(body).digest('base64url');
}

export function createReviewToken(
  userId: string,
  transactionId: string,
  now = Date.now(),
  key = secret(),
): string {
  const body = Buffer.from(
    JSON.stringify({ t: transactionId, u: userId, e: now + TTL_MS } satisfies Payload),
  ).toString('base64url');
  return `${body}.${sign(body, key)}`;
}

/** Returns who and what the token is for, or null for anything not genuine and in date. */
export function verifyReviewToken(
  token: unknown,
  now = Date.now(),
  key = secret(),
): { userId: string; transactionId: string } | null {
  if (typeof token !== 'string') return null;
  const [body, mac, extra] = token.split('.');
  if (!body || !mac || extra !== undefined) return null;

  const expected = Buffer.from(sign(body, key));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload.t !== 'string' || typeof payload.u !== 'string') return null;
  if (typeof payload.e !== 'number' || payload.e < now) return null;
  return { userId: payload.u, transactionId: payload.t };
}
