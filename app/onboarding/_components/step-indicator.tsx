/**
 * Horizontal pip progress bar for onboarding.
 * Server component — pages pass the current step (1..4).
 */
export function StepIndicator({
  step,
  total = 4,
}: {
  step: number;
  total?: number;
}) {
  return (
    <div
      className="flex items-center gap-1.5"
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={step}
      aria-label={`Step ${step} of ${total}`}
    >
      {Array.from({ length: total }, (_, i) => i + 1).map((s) => (
        <span
          key={s}
          aria-hidden
          className="h-1 flex-1 rounded-full transition-colors"
          style={{
            background:
              s <= step ? 'var(--color-primary)' : 'var(--color-border)',
          }}
        />
      ))}
    </div>
  );
}
