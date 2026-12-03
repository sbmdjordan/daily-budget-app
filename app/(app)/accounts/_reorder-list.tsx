'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { GripVertical } from 'lucide-react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { formatGbp } from '@/lib/format';
import { cn } from '@/lib/utils';
import { reorderAccounts } from '@/lib/accounts/actions';

const TYPE_LABEL: Record<string, string> = {
  checking: 'Current',
  savings: 'Savings',
  credit: 'Credit',
  cash: 'Cash',
  investment: 'Investment',
};

type Account = {
  id: string;
  name: string;
  type: string;
  balanceMinor: number;
  excludeFromNetWorth: boolean;
};

export function ReorderableAccountList({ accounts }: { accounts: Account[] }) {
  const [items, setItems] = useState(accounts);
  const [, startTransition] = useTransition();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    setItems((current) => {
      const oldIndex = current.findIndex((a) => a.id === active.id);
      const newIndex = current.findIndex((a) => a.id === over.id);
      const next = arrayMove(current, oldIndex, newIndex);
      startTransition(() => {
        reorderAccounts(next.map((a) => a.id)).catch(() => {
          setItems(current); // revert if the save fails
        });
      });
      return next;
    });
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={items.map((a) => a.id)} strategy={verticalListSortingStrategy}>
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {items.map((a) => (
            <SortableAccountRow key={a.id} account={a} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableAccountRow({ account }: { account: Account }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: account.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn('flex items-center bg-surface', isDragging && 'relative z-10 shadow-lg')}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${account.name}`}
        className="flex shrink-0 touch-none items-center justify-center self-stretch px-2 text-muted-foreground/50 transition hover:text-muted-foreground"
      >
        <GripVertical className="size-4" strokeWidth={2} />
      </button>
      <Link
        href={`/accounts/${account.id}`}
        className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3.5 pr-4 transition hover:bg-muted/40"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-[13px] font-semibold text-foreground"
            aria-hidden
          >
            {account.name.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold">{account.name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {TYPE_LABEL[account.type] ?? account.type}
              {account.excludeFromNetWorth && (
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] normal-case tracking-normal text-muted-foreground">
                  Not in net worth
                </span>
              )}
            </p>
          </div>
        </div>
        <span
          className={cn(
            'shrink-0 font-mono text-[15px] font-semibold tabular-nums',
            account.balanceMinor < 0 && 'text-destructive',
          )}
        >
          {formatGbp(account.balanceMinor)}
        </span>
      </Link>
    </li>
  );
}
