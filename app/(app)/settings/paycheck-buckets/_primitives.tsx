'use client';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * Two-segment Yes/No control. Ink-coloured chip behind the selected option
 * — same vocabulary as the segmented type-picker on /transactions/new.
 */
export function YesNo({
  value,
  onChange,
  ariaLabel,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-muted/60 p-1"
    >
      <button
        type="button"
        role="radio"
        aria-checked={!value}
        onClick={() => onChange(false)}
        className={cn(
          'rounded-xl py-2 text-[13px] font-semibold transition',
          !value
            ? 'bg-ink text-[color:var(--ink-foreground)] shadow-sm'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        No
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={value}
        onClick={() => onChange(true)}
        className={cn(
          'rounded-xl py-2 text-[13px] font-semibold transition',
          value
            ? 'bg-ink text-[color:var(--ink-foreground)] shadow-sm'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        Yes
      </button>
    </div>
  );
}

/**
 * 0–100 percent input with a trailing `%` glyph. Mono digits, fixed width.
 */
export function PercentInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        pattern="^\d{1,3}$"
        value={value}
        onChange={(e) =>
          onChange(e.target.value.replace(/[^\d]/g, '').slice(0, 3))
        }
        className="h-11 w-24 rounded-xl text-right font-mono text-[15px]"
      />
      <span className="text-[13px] text-muted-foreground">%</span>
    </div>
  );
}
