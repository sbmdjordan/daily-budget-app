'use server';

import { redirect } from 'next/navigation';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { parseJsonPayload } from '@/lib/validation';
import { db } from '@/lib/db/client';
import { categories, categoryGroups } from '@/lib/db/schema';
import { revalidateMoney } from '@/lib/revalidate';

const Row = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(60),
  amountMinor: z.number().int().min(0).max(100_000_000),
  fundedFromPlay: z.boolean().optional().default(false),
});

const Payload = z.object({
  fixed: z.array(Row).max(100),
  variable: z.array(Row).max(100),
});

export async function saveCategorySettings(formData: FormData) {
  const userId = await requireUserId();

  const parsed = parseJsonPayload(Payload, formData.get('payload'));

  await db.transaction(async (tx) => {
    // Ensure the user has groups for Fixed + Variable. If a group doesn't
    // exist yet (edge case — user deleted all categories in a group earlier),
    // create it on demand.
    const existingGroups = await tx
      .select({ id: categoryGroups.id, name: categoryGroups.name })
      .from(categoryGroups)
      .where(eq(categoryGroups.userId, userId));

    const groupIdByName = new Map(existingGroups.map((g) => [g.name, g.id]));

    async function ensureGroup(name: 'Fixed' | 'Variable', sortOrder: number) {
      const existing = groupIdByName.get(name);
      if (existing) return existing;
      const [created] = await tx
        .insert(categoryGroups)
        .values({ userId, name, sortOrder })
        .returning({ id: categoryGroups.id });
      if (!created) throw new Error('Failed to create group');
      groupIdByName.set(name, created.id);
      return created.id;
    }

    const fixedGroupId = parsed.fixed.length > 0 ? await ensureGroup('Fixed', 0) : null;
    const variableGroupId =
      parsed.variable.length > 0 ? await ensureGroup('Variable', 1) : null;

    // Collect all submitted ids per group.
    const submittedFixedIds = parsed.fixed
      .map((r) => r.id)
      .filter((x): x is string => !!x);
    const submittedVariableIds = parsed.variable
      .map((r) => r.id)
      .filter((x): x is string => !!x);
    const allSubmittedIds = [...submittedFixedIds, ...submittedVariableIds];

    // Delete any user-owned category that wasn't in the payload (i.e. removed).
    // Never touch hideFromBudget categories — those are auto-managed (e.g. CC payments).
    if (allSubmittedIds.length > 0) {
      await tx
        .delete(categories)
        .where(
          and(
            eq(categories.userId, userId),
            eq(categories.hideFromBudget, false),
            notInArray(categories.id, allSubmittedIds),
          ),
        );
    } else {
      await tx
        .delete(categories)
        .where(
          and(eq(categories.userId, userId), eq(categories.hideFromBudget, false)),
        );
    }

    // Upsert each row in order, setting sortOrder by index.
    type RowIn = z.infer<typeof Row>;
    async function applyRows(groupId: string | null, rows: RowIn[]) {
      if (!groupId) return;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!;
        // From-Play categories carry no envelope — force their budget to 0.
        const amountMinor = r.fundedFromPlay ? 0 : r.amountMinor;
        if (r.id) {
          await tx
            .update(categories)
            .set({
              name: r.name,
              defaultAmountMinor: amountMinor,
              fundedFromPlay: r.fundedFromPlay,
              groupId,
              sortOrder: i,
            })
            .where(and(eq(categories.id, r.id), eq(categories.userId, userId)));
        } else {
          await tx.insert(categories).values({
            userId,
            groupId,
            name: r.name,
            defaultAmountMinor: amountMinor,
            fundedFromPlay: r.fundedFromPlay,
            sortOrder: i,
          });
        }
      }
    }

    await applyRows(fixedGroupId, parsed.fixed);
    await applyRows(variableGroupId, parsed.variable);

    // Clean up any empty groups (e.g. user removed all categories from one group).
    const groupsWithCounts = await tx
      .select({ id: categoryGroups.id })
      .from(categoryGroups)
      .where(eq(categoryGroups.userId, userId));

    if (groupsWithCounts.length > 0) {
      const groupIds = groupsWithCounts.map((g) => g.id);
      const used = await tx
        .selectDistinct({ groupId: categories.groupId })
        .from(categories)
        .where(inArray(categories.groupId, groupIds));
      const usedSet = new Set(used.map((u) => u.groupId));
      const orphaned = groupIds.filter((id) => !usedSet.has(id));
      if (orphaned.length > 0) {
        await tx
          .delete(categoryGroups)
          .where(inArray(categoryGroups.id, orphaned));
      }
    }
  });

  revalidateMoney('/settings/categories');
  redirect('/budget');
}
