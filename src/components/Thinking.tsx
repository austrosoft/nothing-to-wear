"use client";

import { useEffect, useState } from "react";

/**
 * The wait, shared by both stylists so they feel the same.
 *
 * Reasoning over a closet takes seconds to tens of seconds. A bare spinner in
 * that gap reads as a hang, so this says what is happening, how long it has
 * been, and roughly how long it takes — and shows the shape of the answer
 * while it waits. The seconds count up live; the caption advances through
 * `stages` as time passes.
 *
 * Extracted from StylistWorkbench's own `Thinking` (alpha-03) with its markup
 * unchanged, so classic renders exactly what it did.
 */
export interface ThinkingStage {
  at: number;
  text: string;
}

/** The long wait's captions: reading, combining, writing up. */
export const LONG_STAGES: ThinkingStage[] = [
  { at: 0, text: "Reading your closet…" },
  { at: 5, text: "Holding pieces up against each other…" },
  { at: 14, text: "Writing up why each look works…" },
  { at: 30, text: "Still going. A good answer is worth the wait." },
];

export default function Thinking({
  stages,
  blurb,
}: {
  stages: ThinkingStage[];
  blurb: string;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const id = setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, []);

  const stage = stages.filter((s) => elapsed >= s.at).at(-1) ?? stages[0];

  return (
    <div className="card mt-3 overflow-hidden" data-testid="thinking">
      {/* The words come first. A full-height skeleton above them would push the
          only honest part of this screen below the fold. */}
      <div className="space-y-1.5 p-3.5">
        <div className="flex items-center gap-2">
          {/* A dot with a ring that keeps ringing: motion you notice from
              across a room, not just a number changing. */}
          <span className="relative flex size-2.5 shrink-0" aria-hidden>
            <span className="absolute inline-flex size-full rounded-full bg-accent opacity-60 motion-safe:animate-ping" />
            <span className="relative inline-flex size-2.5 rounded-full bg-accent motion-reduce:animate-pulse" />
          </span>
          <p
            className="text-[15px] font-medium"
            role="status"
            aria-live="polite"
          >
            {stage.text}
          </p>
          <span
            className="ml-auto text-[12px] tabular-nums text-muted"
            data-testid="thinking-seconds"
          >
            {elapsed}s
          </span>
        </div>
        <p className="text-[13px] leading-relaxed text-muted">{blurb}</p>
      </div>

      {/* The shape of the answer, so the wait has somewhere to land. Purely
          decorative — a suggestion of a flat-lay, not a reading of the board.

          VISIBLY MOVING (alpha-03): "there should be an animation there... so
          that it's clear that something is going on." The pieces pulse one
          after another, as if being picked up in turn, and a sheen sweeps
          across. Under prefers-reduced-motion the sweep is gone and only the
          gentle opacity pulse remains. */}
      <div
        className="relative w-full overflow-hidden border-t border-edge bg-sunk"
        style={{ aspectRatio: "3 / 4" }}
        aria-hidden
      >
        <Ghost x={30} y={6} w={40} h={32} delay={0} />
        <Ghost x={4} y={12} w={22} h={34} delay={0.3} />
        <Ghost x={30} y={42} w={40} h={38} delay={0.6} />
        <Ghost x={36} y={83} w={28} h={12} delay={0.9} />
        <div className="thinking-sweep pointer-events-none absolute inset-0" />
      </div>
    </div>
  );
}

function Ghost({
  x,
  y,
  w,
  h,
  delay,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  delay: number;
}) {
  return (
    <div
      className="absolute animate-pulse rounded-xl bg-edge/70"
      style={{
        left: `${x}%`,
        top: `${y}%`,
        width: `${w}%`,
        height: `${h}%`,
        animationDelay: `${delay}s`,
      }}
    />
  );
}
