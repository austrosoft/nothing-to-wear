"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { StylistVersion } from "@/lib/stylist-version";

/**
 * The new stylist, on or off — two places, one behaviour.
 *
 * On every account (alpha-02): Dominik wants it open and self-serve, like
 * "try the new version, switch back anytime". The header switch IS the
 * invitation and the way back, so there is no separate banner. "alpha" is our
 * word and never reaches the screen: she sees "New stylist (beta)".
 *
 * It SAVES ON TAP, like every toggle row: there is no "Save" to forget, and a
 * switch that looks flipped but was not stored is the worst of both. A failed
 * save says so beside the control — the place she is looking.
 *
 * Switching loses nothing: both stylists save to the same `outfits` table.
 */
function useVersionToggle(version: StylistVersion, source: "account" | "header") {
  const router = useRouter();
  const [pending, setPending] = useState<StylistVersion | null>(null);
  const [failed, setFailed] = useState(false);
  const on = (pending ?? version) === "alpha";

  async function flip() {
    const next: StylistVersion = on ? "classic" : "alpha";
    setPending(next);
    setFailed(false);
    try {
      const res = await fetch("/api/stylist-version", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: next, source }),
      });
      if (!res.ok) throw new Error(String(res.status));
      router.refresh();
      // Held until the refresh lands, so the switch never flickers back.
      setTimeout(() => setPending(null), 1500);
    } catch {
      setPending(null);
      setFailed(true);
    }
  }
  return { on, failed, flip };
}

function Knob({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-edge"}`}
    >
      <span
        className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`}
      />
    </span>
  );
}

/** The /stylist header's one action slot, so it costs no height. */
export default function VersionSwitch({ version }: { version: StylistVersion }) {
  const { on, failed, flip } = useVersionToggle(version, "header");
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid="alpha-switch"
      onClick={() => void flip()}
      className="tap -mr-1 flex shrink-0 items-center gap-2 px-1 text-[13px] font-medium active:opacity-70"
    >
      <span className={failed ? "text-danger" : on ? "text-ink" : "text-muted"}>
        {failed ? "Didn't save" : "New stylist (beta)"}
      </span>
      <Knob on={on} />
    </button>
  );
}

/**
 * The /account row: its own card near the top, where a tester looks for a
 * setting. The whole row is the target, not just the knob.
 */
export function BetaToggleRow({ version }: { version: StylistVersion }) {
  const { on, failed, flip } = useVersionToggle(version, "account");
  return (
    <section className="card mt-3" data-testid="beta-row">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        data-testid="beta-toggle"
        onClick={() => void flip()}
        className="flex min-h-11 w-full items-center gap-3 px-3.5 py-3 text-left active:opacity-70"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">New stylist (beta)</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted">
            Try the new way to get outfits. Switch back anytime.
          </span>
        </span>
        <Knob on={on} />
      </button>
      {failed && (
        <p className="px-3.5 pb-3 text-[13px] text-danger" role="alert">
          That didn&apos;t save. Try again in a moment.
        </p>
      )}
    </section>
  );
}
