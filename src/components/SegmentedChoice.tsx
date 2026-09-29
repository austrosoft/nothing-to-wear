"use client";

/**
 * One pill track, two to five equal parts, exactly one on — the Formality
 * control's look, for a choice between NAMED things.
 *
 * Three or fewer options are shown, not hidden behind a menu, and chips signal
 * "pick several", which a single choice is not. A segmented control is one
 * visual object, so it reads as a setting rather than as more example prompts
 * (coordination/ux/knowledge-base.md §4). Client-safe; imports nothing.
 */
export default function SegmentedChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  testId,
}: {
  /** Names the group for assistive tech; the visible label is the caller's. */
  label: string;
  /** `disabled` greys one option out while leaving it on screen. */
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex min-w-0 flex-1 gap-1 rounded-2xl bg-sunk p-1" data-testid={testId}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-value={o.value}
            disabled={disabled || o.disabled}
            aria-disabled={disabled || o.disabled || undefined}
            onClick={() => onChange(o.value)}
            className={`min-h-11 min-w-0 flex-1 rounded-xl px-1 text-[13px] font-medium transition-colors disabled:cursor-default disabled:opacity-40 ${
              on ? "bg-accent text-accent-ink" : "text-muted active:bg-surface"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
