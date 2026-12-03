'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { NEW_ACCOUNT_FIELDS, openingBalanceMinor } from '@/lib/accounts/new-account';
import { parse } from '@/lib/validation';

const AccountInput = z.object(NEW_ACCOUNT_FIELDS);

export async function createFirstAccount(formData: FormData) {
  const userId = await requireUserId();

  const data = parse(AccountInput, {
    name: formData.get('name'),
    type: formData.get('type'),
    balance: formData.get('balance'),
  });

  await db.insert(financialAccounts).values({
    userId,
    name: data.name,
    type: data.type,
    balanceMinor: openingBalanceMinor(data),
  });

  redirect('/onboarding/paycheck-setup');
}
