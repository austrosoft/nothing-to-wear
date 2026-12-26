"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import { MONTH_NAMES, dayLabel, monthGrid, today } from "@/lib/outfits/days";

/**
 * "Which day?" for one look in a suitcase: a month, and one tap on a day.
 *
 * Its own grid rather than `<input type="date">`: opening an empty one on iOS
 * fills in today and fires a change at once, which would file the look under a
 * day nobody chose. Here the tap on a day IS the choice, so it commits and
 * closes; the scrim leaves things as they were.
 *
 * It opens on the month she is planning (the look's own day, else the last day
 * planned in this suitcase), and marks days that already have a look, because
 * "which days are left" is the question while filling a trip.
 */
export default function DaySheet({
  lookName,
  day,
  planned,
  onPick,
  onClose,
}: {
  lookName: string;
  day: string | null;
  /** Every day other looks in this suitcase are on. */
  planned: string[];
  onPick: (day: string | null) => void;
  onClose: () => void;
}) {
  const now = today();
  const [[year, month], setMonth] = useState<[number, number]>(() => {
    const start = day ?? [...planned].sort().at(-1) ?? now;
    const [y, m] = start.split("-").map(Number);
    return [y, m - 1];
  });
  const step = (by: number) =>
    setMonth(([y, m]) => {
      const next = new Date(Date.UTC(y, m + by, 1));
      return [next.getUTCFullYear(), next.getUTCMonth()];
    });
  const cells = monthGrid(year, month);
  const marked = cells.some((c) => c && planned.includes(c));

  return (
    <Sheet
      open
      label="Which day?"
      onClose={onClose}
      head={
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold">Which day?</h2>
            <p className="truncate text-[13px] text-muted">{lookName}</p>
          </div>
          <button type="button" onClick={onClose} className="tap -mr-2 shrink-0 px-2 text-[15px] text-muted active:opacity-60">
            Cancel
          </button>
        </div>
      }
    >
      <div data-testid="day-sheet">
        <div className="flex items-center justify-between">
          <Arrow label="Previous month" onClick={() => step(-1)} d="m15 5-7 7 7 7" />
          <p className="text-[15px] font-medium" aria-live="polite" data-testid="day-month">
            {MONTH_NAMES[month]} {year}
          </p>
          <Arrow label="Next month" onClick={() => step(1)} d="m9 5 7 7-7 7" />
        </div>

        <div className="mt-1 grid grid-cols-7 text-center text-[11px] font-medium text-muted" aria-hidden>
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <span key={d} className="py-1">
              {d}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((c, i) => {
            if (!c) return <span key={`blank-${i}`} />;
            const on = c === day;
            const taken = planned.includes(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                aria-label={`${dayLabel(c)}${taken ? ", has a look" : ""}`}
                onClick={() => onPick(c)}
                className="flex h-12 items-center justify-center active:opacity-60"
                data-testid="day-cell"
                data-day={c}
              >
                <span
                  className={`relative flex size-10 items-center justify-center rounded-full border text-[15px] tabular-nums ${
                    on
                      ? "border-accent bg-accent/10 font-semibold text-accent"
                      : c === now
                        ? "border-edge font-semibold"
                        : "border-transparent"
                  } ${c < now && !on ? "text-muted" : ""}`}
                >
                  {Number(c.slice(8))}
                  {taken && <span className="absolute bottom-1 size-1.5 rounded-full bg-accent" />}
                </span>
              </button>
            );
          })}
        </div>

        {marked && (
          <p className="mt-2 flex items-center justify-center gap-1.5 text-[12px] text-muted">
            <span className="size-1.5 rounded-full bg-accent" aria-hidden /> already has a look
          </p>
        )}

        {day && (
          <button type="button" onClick={() => onPick(null)} className="btn-ghost mt-3 w-full" data-testid="day-clear">
            Take it off {dayLabel(day)}
          </button>
        )}
      </div>
    </Sheet>
  );
}

function Arrow({ label, onClick, d }: { label: string; onClick: () => void; d: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="tap flex items-center justify-center text-accent active:opacity-60">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={d} />
      </svg>
    </button>
  );
}
