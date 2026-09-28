"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { StylistVersion } from "@/lib/stylist-version";

/**
 * "New stylist (alpha)", on or off. Rendered only for accounts the owner has
 * granted — everybody else gets the header they always had.
 *
 * In the header's one action slot, so it costs no height: the rule is one 52px
 * row per page, and a second row just for a switch would push the stylist's
 * own field down for the two people who can see it.
 *
 * Switching loses nothing: both stylists save to the same `outfits` table.
 */
export default function VersionSwitch({ version }: { version: StylistVersion }) {
  const router = useRouter();
  const [pending, setPending] = useState<StylistVersion | null>(null);
  const on = (pending ?? version) === "alpha";

  async function flip() {
    const next: StylistVersion = on ? "classic" : "alpha";
    setPending(next);
    try {
      await fetch("/api/stylist-version", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: next }),
      });
    } finally {
      router.refresh();
      // Held until the refresh lands, so the switch never flickers back.
      setTimeout(() => setPending(null), 1500);
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid="alpha-switch"
      onClick={() => void flip()}
      className="tap -mr-1 flex shrink-0 items-center gap-2 px-1 text-[13px] font-medium active:opacity-70"
    >
      <span className={on ? "text-ink" : "text-muted"}>New stylist (alpha)</span>
      <span
        aria-hidden
        className={`relative h-6 w-10 rounded-full transition-colors ${on ? "bg-accent" : "bg-edge"}`}
      >
        <span
          className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}
