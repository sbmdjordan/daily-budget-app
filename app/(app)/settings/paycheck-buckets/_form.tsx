'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { savePaycheckBuckets } from './actions';
import { PercentInput, YesNo } from './_primitives';

type Props = {
  initial: {
    investPercent: number;
    givePercent: number;
    selfInvestPercent: number;
    hasCcDebt: boolean;
    debtPercent: number;
    selfEmployed: boolean;
    taxPercent: number;
    baselinePayMinor: number | null;
  };
};

function clampPercent(s: string): number {
  const n = parseInt(s, 10);
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

export function PaycheckBucketsForm({ initial }: Props) {
  const [investPercent, setInvestPercent] = useState(String(initial.investPercent));
  const [givePercent, setGivePercent] = useState(String(initial.givePercent));
  const [selfInvestPercent, setSelfInvestPercent] = useState(
    String(initial.selfInvestPercent),
  );
  const [hasCcDebt, setHasCcDebt] = useState(initial.hasCcDebt);
  const [debtPercent, setDebtPercent] = useState(String(initial.debtPercent));
  const [selfEmployed, setSelfEmployed] = useState(initial.selfEmployed);
  const [taxPercent, setTaxPercent] = useState(String(initial.taxPercent));
  const [baselinePay, setBaselinePay] = useState(
    initial.baselinePayMinor != null ? (initial.baselinePayMinor / 100).toFixed(2) : '',
  );

  const baselineNum = parseFloat(baselinePay);
  const baselinePayMinor =
    Number.isFinite(baselineNum) && baselineNum > 0 ? Math.round(baselineNum * 100) : null;

  const payload = JSON.stringify({
    investPercent: clampPercent(investPercent),
    givePercent: clampPercent(givePercent),
    selfInvestPercent: clampPercent(selfInvestPercent),
    hasCcDebt,
    debtPercent: clampPercent(debtPercent),
    selfEmployed,
    taxPercent: clampPercent(taxPercent),
    baselinePayMinor,
  });

  return (
    <form action={savePaycheckBuckets} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      <Card
        eyebrow="Investing"
        title="Default investing %"
        helper="Share of each paycheck earmarked for investments."
      >
        <div className="flex items-center justify-between">
          <Label htmlFor="invest-percent" className="text-[13.5px] font-medium">
            % of paycheck
          </Label>
          <PercentInput
            id="invest-percent"
            value={investPercent}
            onChange={setInvestPercent}
          />
        </div>
      </Card>

      <Card
        eyebrow="Giving"
        title="Default giving %"
        helper="Share of each paycheck you give away. Comes out before Play money."
      >
        <div className="flex items-center justify-between">
          <Label htmlFor="give-percent" className="text-[13.5px] font-medium">
            % of paycheck
          </Label>
          <PercentInput
            id="give-percent"
            value={givePercent}
            onChange={setGivePercent}
          />
        </div>
      </Card>

      <Card
        eyebrow="Investing in myself"
        title="Default self-investment %"
        helper="Courses, books, growth. Comes out before Play money."
      >
        <div className="flex items-center justify-between">
          <Label htmlFor="self-percent" className="text-[13.5px] font-medium">
            % of paycheck
          </Label>
          <PercentInput
            id="self-percent"
            value={selfInvestPercent}
            onChange={setSelfInvestPercent}
          />
        </div>
      </Card>

      <Card
        eyebrow="Debt"
        title="Do you have credit card debt?"
        helper="High-interest debt should be cleared before investing."
      >
        <YesNo value={hasCcDebt} onChange={setHasCcDebt} ariaLabel="Credit card debt" />
        {hasCcDebt ? (
          <div className="flex items-center justify-between pt-1">
            <Label htmlFor="debt-percent" className="text-[13.5px] font-medium">
              % towards debt
            </Label>
            <PercentInput
              id="debt-percent"
              value={debtPercent}
              onChange={setDebtPercent}
            />
          </div>
        ) : null}
      </Card>

      <Card
        eyebrow="Tax"
        title="Are you self-employed?"
        helper="Sets aside tax from each paycheck."
      >
        <YesNo value={selfEmployed} onChange={setSelfEmployed} ariaLabel="Self-employed" />
        {selfEmployed ? (
          <div className="flex items-center justify-between pt-1">
            <Label htmlFor="tax-percent" className="text-[13.5px] font-medium">
              % towards tax
            </Label>
            <PercentInput
              id="tax-percent"
              value={taxPercent}
              onChange={setTaxPercent}
            />
          </div>
        ) : null}
      </Card>

      <Card
        eyebrow="Pay rise"
        title="Your pay before the rise"
        helper="The percentages above are worked out on this amount, not your new pay. Anything you earn above it is shown as Set aside and kept out of Play money. Leave empty to turn off."
      >
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="baseline-pay" className="text-[13.5px] font-medium">
            Monthly pay (£)
          </Label>
          <Input
            id="baseline-pay"
            value={baselinePay}
            onChange={(e) => setBaselinePay(e.target.value)}
            type="text"
            inputMode="decimal"
            placeholder="e.g. 2500.00"
            className="h-10 w-36 text-right font-mono"
          />
        </div>
      </Card>

      <SubmitButton size="lg" className="h-12 w-full rounded-xl" pendingText="Saving…">
        Save changes
      </SubmitButton>
    </form>
  );
}

function Card({
  eyebrow,
  title,
  helper,
  children,
}: {
  eyebrow: string;
  title: string;
  helper: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-4">
      <div className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {eyebrow}
        </p>
        <h2 className="text-[14px] font-semibold">{title}</h2>
        <p className="text-[12px] leading-relaxed text-muted-foreground">{helper}</p>
      </div>
      {children}
    </section>
  );
}
