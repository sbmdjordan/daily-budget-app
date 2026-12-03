/**
 * Auto-managed "Credit card payments" category.
 *
 * Created when the user toggles "Do you have credit card debt?" to yes.
 * Removed when they toggle to no.
 *
 * `hideFromBudget` keeps it off the Budget tab — it's just a tag for tagging
 * CC-paying transfers, not a budget envelope. The percentage in the paycheck
 * bucket model handles the *amount* planning.
 *
 * `transactions.category_id ON DELETE SET NULL` means tagged transfers stay
 * intact when the category is removed; they just lose the tag.
 */
import { and, eq } from 'drizzle-orm';
import { type Tx } from '@/lib/db/client';
import { categories, categoryGroups } from '@/lib/db/schema';

export const CC_CATEGORY_NAME = 'Credit card payments';

export async function ensureCcCategory(tx: Tx, userId: string): Promise<void> {
  const existing = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.userId, userId), eq(categories.hideFromBudget, true)))
    .limit(1);
  if (existing.length > 0) return;

  let [fixedGroup] = await tx
    .select({ id: categoryGroups.id })
    .from(categoryGroups)
    .where(
      and(eq(categoryGroups.userId, userId), eq(categoryGroups.name, 'Fixed')),
    )
    .limit(1);

  if (!fixedGroup) {
    const [created] = await tx
      .insert(categoryGroups)
      .values({ userId, name: 'Fixed', sortOrder: 0 })
      .returning({ id: categoryGroups.id });
    if (!created) throw new Error('Failed to create category group');
    fixedGroup = created;
  }

  await tx.insert(categories).values({
    userId,
    groupId: fixedGroup.id,
    name: CC_CATEGORY_NAME,
    hideFromBudget: true,
    defaultAmountMinor: 0,
    sortOrder: 999,
  });
}

export async function removeCcCategory(tx: Tx, userId: string): Promise<void> {
  await tx
    .delete(categories)
    .where(and(eq(categories.userId, userId), eq(categories.hideFromBudget, true)));
}
