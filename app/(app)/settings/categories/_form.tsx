'use client';

import { useId, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { SubmitButton } from '@/components/ui/submit-button';
import { saveCategorySettings } from './actions';

type GroupKey = 'fixed' | 'variable';
type Row = {
  localId: string;
  id?: string;
  name: string;
  amount: string; // user-facing text, parsed at submit
  fundedFromPlay: boolean;
};

let counter = 0;
const makeId = () => `r${++counter}`;

function minorToText(m: number): string {
  if (m === 0) return '';
  return (m / 100).toFixed(2);
}

function textToMinor(s: string): number {
  const trimmed = s.trim();
  if (!trimmed) return 0;
  const n = parseFloat(trimmed);
  if (Number.isNaN(n) || n < 0) return 0;
  return Math.round(n * 100);
}

type InitialRow = {
  id: string;
  name: string;
  amountMinor: number;
  fundedFromPlay: boolean;
};

export function CategorySettingsForm({
  initialFixed,
  initialVariable,
}: {
  initialFixed: InitialRow[];
  initialVariable: InitialRow[];
}) {
  const [fixed, setFixed] = useState<Row[]>(() =>
    initialFixed.map((r) => ({
      localId: makeId(),
      id: r.id,
      name: r.name,
      amount: minorToText(r.amountMinor),
      fundedFromPlay: r.fundedFromPlay,
    })),
  );
  const [variable, setVariable] = useState<Row[]>(() =>
    initialVariable.map((r) => ({
      localId: makeId(),
      id: r.id,
      name: r.name,
      amount: minorToText(r.amountMinor),
      fundedFromPlay: r.fundedFromPlay,
    })),
  );

  const formRef = useRef<HTMLFormElement>(null);

  function updateField(group: GroupKey, localId: string, key: 'name' | 'amount', val: string) {
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) =>
      rows.map((r) => (r.localId === localId ? { ...r, [key]: val } : r)),
    );
  }

  function toggleFromPlay(group: GroupKey, localId: string) {
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) =>
      rows.map((r) =>
        r.localId === localId ? { ...r, fundedFromPlay: !r.fundedFromPlay } : r,
      ),
    );
  }

  function removeRow(group: GroupKey, localId: string) {
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) => rows.filter((r) => r.localId !== localId));
  }

  function addRow(group: GroupKey) {
    const newRow: Row = {
      localId: makeId(),
      name: '',
      amount: '',
      fundedFromPlay: false,
    };
    const setter = group === 'fixed' ? setFixed : setVariable;
    setter((rows) => [...rows, newRow]);
    requestAnimationFrame(() => {
      const el = formRef.current?.querySelector<HTMLInputElement>(
        `input[data-name-id="${newRow.localId}"]`,
      );
      el?.focus();
    });
  }

  const toPayloadRow = (r: Row) => ({
    id: r.id,
    name: r.name.trim(),
    amountMinor: r.fundedFromPlay ? 0 : textToMinor(r.amount),
    fundedFromPlay: r.fundedFromPlay,
  });

  const payload = JSON.stringify({
    fixed: fixed.filter((r) => r.name.trim()).map(toPayloadRow),
    variable: variable.filter((r) => r.name.trim()).map(toPayloadRow),
  });

  // Reserved total excludes from-Play categories (they have no set budget).
  const reservedOf = (rows: Row[]) =>
    rows.reduce((s, r) => s + (r.fundedFromPlay ? 0 : textToMinor(r.amount)), 0);
  const totalMonthly = reservedOf(fixed) + reservedOf(variable);

  return (
    <form ref={formRef} action={saveCategorySettings} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      <CategoryGroup
        title="Fixed"
        rows={fixed}
        onChange={(id, key, val) => updateField('fixed', id, key, val)}
        onToggleFromPlay={(id) => toggleFromPlay('fixed', id)}
        onRemove={(id) => removeRow('fixed', id)}
        onAdd={() => addRow('fixed')}
      />

      <CategoryGroup
        title="Variable"
        rows={variable}
        onChange={(id, key, val) => updateField('variable', id, key, val)}
        onToggleFromPlay={(id) => toggleFromPlay('variable', id)}
        onRemove={(id) => removeRow('variable', id)}
        onAdd={() => addRow('variable')}
      />

      <div className="sticky bottom-0 -mx-4 border-t bg-background/90 px-4 py-4 backdrop-blur">
        <div className="mb-3 flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">Monthly total</span>
          <span className="text-lg font-semibold tabular-nums">
            £{(totalMonthly / 100).toFixed(2)}
          </span>
        </div>
        <SubmitButton className="w-full" pendingText="Saving…">
          Save changes
        </SubmitButton>
      </div>
    </form>
  );
}

function CategoryGroup({
  title,
  rows,
  onChange,
  onToggleFromPlay,
  onRemove,
  onAdd,
}: {
  title: string;
  rows: Row[];
  onChange: (id: string, key: 'name' | 'amount', val: string) => void;
  onToggleFromPlay: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      <ul className="space-y-2">
        {rows.map((row) => (
          <CategoryRow
            key={row.localId}
            row={row}
            onChange={(key, val) => onChange(row.localId, key, val)}
            onToggleFromPlay={() => onToggleFromPlay(row.localId)}
            onRemove={() => onRemove(row.localId)}
          />
        ))}
      </ul>
      <button
        type="button"
        onClick={onAdd}
        className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <Plus className="size-4" />
        Add to {title}
      </button>
    </section>
  );
}

function CategoryRow({
  row,
  onChange,
  onToggleFromPlay,
  onRemove,
}: {
  row: Row;
  onChange: (key: 'name' | 'amount', val: string) => void;
  onToggleFromPlay: () => void;
  onRemove: () => void;
}) {
  const nameId = useId();
  const amountId = useId();
  const fromPlay = row.fundedFromPlay;
  return (
    <li className="space-y-2 rounded-xl border border-border bg-surface/40 p-2.5">
      <div className="flex items-center gap-2">
        <Input
          id={nameId}
          data-name-id={row.localId}
          value={row.name}
          onChange={(e) => onChange('name', e.target.value)}
          placeholder="Category name"
          maxLength={60}
          className="flex-1"
        />
        {fromPlay ? (
          <span className="w-[88px] shrink-0 text-right text-[12px] font-medium text-muted-foreground">
            from Play
          </span>
        ) : (
          <div className="flex items-center gap-1">
            <span className="text-sm text-muted-foreground">£</span>
            <Input
              id={amountId}
              value={row.amount}
              onChange={(e) => onChange('amount', e.target.value)}
              type="text"
              inputMode="decimal"
              placeholder="0"
              pattern="^\d+(\.\d{1,2})?$"
              className="w-20 text-right"
            />
          </div>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${row.name || 'category'}`}
          className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <label className="flex items-center gap-2 pl-1 text-[12px] text-muted-foreground">
        <input
          type="checkbox"
          checked={fromPlay}
          onChange={onToggleFromPlay}
          className="size-3.5 rounded border-border accent-[color:var(--primary)]"
        />
        Spend from Play money (no set budget)
      </label>
    </li>
  );
}
