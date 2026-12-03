'use client';

import { useId, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { SubmitButton } from '@/components/ui/submit-button';
import { saveCategoriesFromOnboarding } from './actions';

type GroupKey = 'fixed' | 'variable';
type Row = { localId: string; name: string };

let counter = 0;
const makeId = () => `r${++counter}`;

export function CategoriesForm({
  initialFixed,
  initialVariable,
}: {
  initialFixed: string[];
  initialVariable: string[];
}) {
  const [fixed, setFixed] = useState<Row[]>(() =>
    initialFixed.map((name) => ({ localId: makeId(), name })),
  );
  const [variable, setVariable] = useState<Row[]>(() =>
    initialVariable.map((name) => ({ localId: makeId(), name })),
  );

  const formRef = useRef<HTMLFormElement>(null);

  function updateRow(group: GroupKey, localId: string, name: string) {
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) =>
      rows.map((r) => (r.localId === localId ? { ...r, name } : r)),
    );
  }

  function removeRow(group: GroupKey, localId: string) {
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) => rows.filter((r) => r.localId !== localId));
  }

  function addRow(group: GroupKey) {
    const newRow = { localId: makeId(), name: '' };
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) => [...rows, newRow]);
    requestAnimationFrame(() => {
      const el = formRef.current?.querySelector<HTMLInputElement>(
        `input[data-row-id="${newRow.localId}"]`,
      );
      el?.focus();
    });
  }

  const payload = JSON.stringify({
    fixed: fixed.map((r) => r.name.trim()).filter(Boolean),
    variable: variable.map((r) => r.name.trim()).filter(Boolean),
  });

  const totalCount = fixed.length + variable.length;

  return (
    <form ref={formRef} action={saveCategoriesFromOnboarding} className="space-y-7 pb-32">
      <input type="hidden" name="payload" value={payload} />

      <CategoryGroup
        title="Fixed"
        helper="Same every month — rent, utilities, phone, subscriptions."
        rows={fixed}
        onChange={(id, name) => updateRow('fixed', id, name)}
        onRemove={(id) => removeRow('fixed', id)}
        onAdd={() => addRow('fixed')}
      />

      <CategoryGroup
        title="Variable"
        helper="Changes month to month — groceries, eating out, transport, hobbies."
        rows={variable}
        onChange={(id, name) => updateRow('variable', id, name)}
        onRemove={(id) => removeRow('variable', id)}
        onAdd={() => addRow('variable')}
      />

      <div
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background/85 px-5 pt-3 backdrop-blur"
        style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto max-w-md">
          <SubmitButton
            size="lg"
            className="h-12 w-full rounded-xl"
            disabled={totalCount === 0}
            pendingText="Saving…"
          >
            Continue
          </SubmitButton>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            {totalCount === 0
              ? 'Add at least one category.'
              : `${totalCount} ${totalCount === 1 ? 'category' : 'categories'} so far`}
          </p>
        </div>
      </div>
    </form>
  );
}

function CategoryGroup({
  title,
  helper,
  rows,
  onChange,
  onRemove,
  onAdd,
}: {
  title: string;
  helper: string;
  rows: Row[];
  onChange: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {title}
        </h2>
        <p className="text-[12px] leading-relaxed text-muted-foreground">{helper}</p>
      </div>
      <ul className="space-y-2">
        {rows.map((row) => (
          <CategoryRow
            key={row.localId}
            row={row}
            onChange={(name) => onChange(row.localId, name)}
            onRemove={() => onRemove(row.localId)}
          />
        ))}
      </ul>
      <button
        type="button"
        onClick={onAdd}
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary transition hover:opacity-80"
      >
        <Plus className="size-3.5" strokeWidth={2.25} />
        Add to {title.toLowerCase()}
      </button>
    </section>
  );
}

function CategoryRow({
  row,
  onChange,
  onRemove,
}: {
  row: Row;
  onChange: (name: string) => void;
  onRemove: () => void;
}) {
  const id = useId();
  return (
    <li className="flex items-center gap-2">
      <Input
        id={id}
        data-row-id={row.localId}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const form = e.currentTarget.form;
          if (!form) return;
          const inputs = Array.from(
            form.querySelectorAll<HTMLInputElement>('input[data-row-id]'),
          );
          const idx = inputs.indexOf(e.currentTarget);
          const next = inputs[idx + 1];
          if (next) next.focus();
          else e.currentTarget.blur();
        }}
        value={row.name}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Category name"
        maxLength={60}
        className="h-11 flex-1 text-[14px]"
      />
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${row.name || 'category'}`}
        className="inline-flex size-9 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground"
      >
        <X className="size-4" strokeWidth={1.75} />
      </button>
    </li>
  );
}
