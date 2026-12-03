import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyReviewToken } from '@/lib/push/token';
import { fileSpend } from '@/lib/push/review';
import { revalidateMoney } from '@/lib/revalidate';

/**
 * A category button tapped on a review pop-up. Called by the service worker
 * in the background, so it authenticates with the notification's own signed
 * token rather than a session — see `lib/push/token.ts` for what that token
 * can and cannot do.
 */
const Body = z.object({ token: z.string().max(2000), categoryId: z.uuid() });

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });

  const claim = verifyReviewToken(parsed.data.token);
  if (!claim) return NextResponse.json({ ok: false }, { status: 401 });

  const ok = await fileSpend(claim.userId, claim.transactionId, parsed.data.categoryId);
  if (!ok) return NextResponse.json({ ok: false }, { status: 404 });

  revalidateMoney();
  return NextResponse.json({ ok: true });
}
