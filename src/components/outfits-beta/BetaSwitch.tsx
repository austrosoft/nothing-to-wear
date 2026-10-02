"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * "New outfits (beta)", on or off — the Outfits header's one action.
 *
 * Dominik: "The beta should be a switch like it was before." It is the old
 * "New stylist (beta)" switch's shape: self-serve, saves on tap (no Save to
 * forget), and a failed save says so on the control itself. Both pages read
 * the same looks and suitcases, so switching loses nothing.
 *
 * On, /outfits sends you to the beta; off, /outfits/beta sends you back. The
 * switch navigates itself so the flip is visible at once.
 */
export default function BetaSwitch({ on: initial }: { on: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const on = pending ?? initial;

  async function flip() {
    const next = !on;
    setPending(next);
    setFailed(false);
    try {
      const res = await fetch("/api/outfits-beta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      if (!res.ok) throw new Error(String(res.status));
      router.replace(next ? "/outfits/beta" : "/outfits");
      router.refresh();
    } catch {
      setPending(null);
      setFailed(true);
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid="outfits-beta-switch"
      onClick={() => void flip()}
      className="tap -mr-1 flex shrink-0 items-center gap-2 px-1 text-[13px] font-medium active:opacity-70"
    >
      <span className={failed ? "text-danger" : on ? "text-ink" : "text-muted"}>
        {failed ? "Didn't save" : "New outfits (beta)"}
      </span>
      <span
        aria-hidden
        className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-edge"}`}
      >
        <span
          className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}
