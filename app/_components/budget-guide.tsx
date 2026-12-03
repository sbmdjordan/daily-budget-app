/**
 * Shared budget-setting guide. Rendered in two places:
 *   - /onboarding/budget-intro (during first-time setup)
 *   - /settings/budget-guide (any time after, for review)
 * The wrapping page provides its own header + CTA so the content is reusable.
 */
export function BudgetGuide() {
  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-[15px] font-semibold">Two kinds of spending</h2>

        <div className="mt-4 space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Fixed
          </h3>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Rent, utilities, phone, subscriptions.
          </p>
          <p className="text-[13px] leading-relaxed">
            <span className="text-primary">→ </span>
            Look at your latest bill. Exact number — no guessing.
          </p>
        </div>

        <div className="mt-5 space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Variable
          </h3>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Groceries, eating out, transport, toiletries, entertainment,
            clothes — anything that changes month to month.
          </p>
          <p className="text-[13px] leading-relaxed">
            <span className="text-primary">→ </span>
            Roughly how much per month — you already know. Add 10–20% so a
            slightly-bigger month doesn&apos;t blow the budget.
          </p>
        </div>
      </section>

      <section className="rounded-2xl bg-muted/70 p-5">
        <p className="text-[13px] font-semibold">A note on accuracy</p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          For umbrella categories — especially <strong className="font-semibold text-foreground">Subscriptions</strong>{' '}
          — add every line item up. Netflix, Spotify, iCloud, whatever you pay
          monthly. Don&apos;t estimate. People consistently underestimate this
          one because they forget what they&apos;re paying for.
        </p>
      </section>

      <section className="rounded-2xl border border-dashed border-border p-5 text-[13px] leading-relaxed text-muted-foreground">
        Skip any you&apos;re unsure about — they default to £0 and you can set
        them later.
      </section>
    </div>
  );
}
