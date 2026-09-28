"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ItemCard from "./ItemCard";
import StickyAction from "./StickyAction";
import { WEAR_TYPE_LABELS, WEAR_TYPES, type WearType } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

/**
 * The closet in Select mode: tap garments, then set what they are for.
 *
 * "Tagging 172 garments one at a time is the feature failing." Search still
 * works, so "Zadig" → Select all → Work is three taps for her whole work
 * wardrobe. One request however many are picked.
 *
 * The action bar is sticky, not fixed, for the reason StickyAction gives, and
 * the result is said beside it — "Set 12 to Work" — because a bulk change
 * that shows nothing is a change she will make twice.
 */
export default function SelectGrid({ items, doneHref }: { items: Item[]; doneHref: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const all = picked.size === items.length && items.length > 0;

  async function apply(wearType: WearType | null) {
    if (!picked.size || busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const res = await fetch("/api/items/wear-type", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [...picked], wearType }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setSaid(body?.error ?? "That did not save. Try again.");
        return;
      }
      const n = body.data.updated as number;
      setSaid(
        wearType
          ? `Set ${n} to ${WEAR_TYPE_LABELS[wearType]}`
          : `Cleared ${n}`,
      );
      setPicked(new Set());
      // The cards are server-rendered: without this they keep their old type.
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            select={{ on: picked.has(item.id), onToggle: () => toggle(item.id) }}
          />
        ))}
      </div>

      <StickyAction>
        <div className="card space-y-2 px-3 py-2.5" data-testid="select-bar">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium" aria-live="polite">
              {said ?? `${picked.size} selected`}
            </p>
            <div className="flex gap-1">
              <button
                type="button"
                className="tap rounded-lg px-2.5 text-[13px] font-medium text-accent active:bg-sunk"
                onClick={() => setPicked(all ? new Set() : new Set(items.map((i) => i.id)))}
              >
                {all ? "None" : `All ${items.length}`}
              </button>
              <Link
                href={doneHref}
                className="tap flex items-center rounded-lg px-2.5 text-[13px] font-medium text-muted active:bg-sunk"
              >
                Done
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {WEAR_TYPES.map((w) => (
              <button
                key={w}
                type="button"
                disabled={!picked.size || busy}
                onClick={() => apply(w)}
                className="btn-primary min-h-11 px-1 text-[13px] disabled:opacity-40"
              >
                {WEAR_TYPE_LABELS[w]}
              </button>
            ))}
            <button
              type="button"
              disabled={!picked.size || busy}
              onClick={() => apply(null)}
              className="min-h-11 rounded-xl border border-edge px-1 text-[13px] font-medium disabled:opacity-40 active:bg-sunk"
            >
              Clear
            </button>
          </div>
        </div>
      </StickyAction>
    </>
  );
}
