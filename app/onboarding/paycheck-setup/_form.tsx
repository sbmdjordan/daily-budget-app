'use client';

import { useState } from 'react';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { savePaycheckSetup } from './actions';
import { PercentInput, YesNo } from '@/app/(app)/settings/paycheck-buckets/_primitives';

type Props = {
  initial: {
    hasCcDebt: boolean;
    debtPercent: number;
    selfEmployed: boolean;
    taxPercent: number;
  };
};

function clampPercent(s: string): number {
  const n = parseInt(s, 10);
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

export function PaycheckSetupForm({ initial }: Props) {
  const [hasCcDebt, setHasCcDebt] = useState(initial.hasCcDebt);
  const [debtPercent, setDebtPercent] = useState(String(initial.debtPercent));
  const [selfEmployed, setSelfEmployed] = useState(initial.selfEmployed);
  const [taxPercent, setTaxPercent] = useState(String(initial.taxPercent));

  const payload = JSON.stringify({
    hasCcDebt,
    debtPercent: clampPercent(debtPercent),
    selfEmployed,
    taxPercent: clampPercent(taxPercent),
  });

  return (
    <form action={savePaycheckSetup} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      <section className="space-y-4 rounded-2xl border border-border bg-surface p-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Debt
          </p>
          <h2 className="text-[14px] font-semibold">
            Do you have credit card debt?
          </h2>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            If yes, paying it down comes first — high-interest debt costs you
            more than investments earn.
          </p>
        </div>
        <YesNo value={hasCcDebt} onChange={setHasCcDebt} ariaLabel="Credit card debt" />
        {hasCcDebt ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="debt-percent" className="text-[13.5px] font-medium">
                % towards debt
              </Label>
              <PercentInput
                id="debt-percent"
                value={debtPercent}
                onChange={setDebtPercent}
              />
            </div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              20% is a solid default. Edit any time from Settings.
            </p>
          </div>
        ) : null}
      </section>

      <section className="space-y-4 rounded-2xl border border-border bg-surface p-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Tax
          </p>
          <h2 className="text-[14px] font-semibold">Are you self-employed?</h2>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            If yes, set aside tax from each paycheck so it&apos;s ready when
            HMRC comes calling.
          </p>
        </div>
        <YesNo value={selfEmployed} onChange={setSelfEmployed} ariaLabel="Self-employed" />
        {selfEmployed ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="tax-percent" className="text-[13.5px] font-medium">
                % towards tax
              </Label>
              <PercentInput
                id="tax-percent"
                value={taxPercent}
                onChange={setTaxPercent}
              />
            </div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              A safe starting point is 25–30%. Adjust once you know your bracket.
            </p>
          </div>
        ) : null}
      </section>

      <SubmitButton size="lg" className="h-12 w-full rounded-xl" pendingText="Saving…">
        Continue
      </SubmitButton>
    </form>
  );
}
