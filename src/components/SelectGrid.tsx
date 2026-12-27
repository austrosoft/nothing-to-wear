"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ItemCard from "./ItemCard";
import StickyAction from "./StickyAction";
import { DEFAULT_WEAR_TYPE, WEAR_TYPE_LABELS, type WearType } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

/**
 * The closet in Select mode: tap garments, then say what they are for.
 *
 * "Tagging 172 garments one at a time is the feature failing." Search still
 * works, so "Marlow" (a brand) → Select all → Work only is three taps for her whole work
 * wardrobe. One request however many are picked.
 *
 * wear-02: Select is a header action now (the iOS Photos convention), not a
 * chip that read as a filter, and the bar asks TWO decisions — Work only, Not
 * for work — because Anytime is the default and those are the exceptions.
 * "Reset to Anytime" is quiet, and exists only to undo a mistaken tag; Undo
 * does the same for the last change, for six seconds.
 *
 * The picked set lives in a provider so the header's "3 selected" — which the
 * server renders — can read it.
 */
const Picked = createContext<{
  picked: Set<string>;
  setPicked: (next: Set<string>) => void;
} | null>(null);

export function SelectProvider({ children }: { children: React.ReactNode }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  return <Picked.Provider value={{ picked, setPicked }}>{children}</Picked.Provider>;
}

/** The header subtitle while selecting. */
export function SelectedCount() {
  const n = useContext(Picked)?.picked.size ?? 0;
  return <span data-testid="selected-count">{n ? `${n} selected` : "Tap pieces to select"}</span>;
}

type Change = { label: string; previous: { id: string; wearType: WearType | null }[] };

export default function SelectGrid({ items }: { items: Item[] }) {
  const router = useRouter();
  const ctx = useContext(Picked);
  const [local, setLocal] = useState<Set<string>>(new Set());
  const picked = ctx?.picked ?? local;
  const setPicked = ctx?.setPicked ?? setLocal;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<Change | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const all = picked.size === items.length && items.length > 0;

  async function post(ids: string[], wearType: WearType | null) {
    const res = await fetch("/api/items/wear-type", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids, wearType }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
    return body.data.updated as number;
  }

  /** `null` = back to the app's default, Not for work. */
  async function apply(wearType: WearType | null) {
    if (!picked.size || busy) return;
    setBusy(true);
    setError(null);
    // What Undo puts back: her own tag where she had one, the default where not.
    const previous = items
      .filter((i) => picked.has(i.id))
      .map((i) => ({ id: i.id, wearType: i.wearTypeSource === "her" ? (i.wearType as WearType) : null }));
    try {
      const n = await post([...picked], wearType);
      const label = `${n} set to ${WEAR_TYPE_LABELS[wearType ?? DEFAULT_WEAR_TYPE]}`;
      setLast({ label, previous });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setLast(null), 6000);
      setPicked(new Set());
      // The cards are server-rendered: without this they keep their old type.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!last || busy) return;
    setBusy(true);
    const groups = new Map<WearType | null, string[]>();
    for (const p of last.previous) groups.set(p.wearType, [...(groups.get(p.wearType) ?? []), p.id]);
    try {
      for (const [wearType, ids] of groups) await post(ids, wearType);
      setLast(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not undo. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const none = !picked.size || busy;
  // Visibly flat when there is nothing to act on: a 40%-opacity accent still
  // reads as a live button in dark mode.
  const flat = "disabled:border-transparent disabled:bg-sunk disabled:text-muted disabled:opacity-100";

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
          <div className="flex min-h-8 items-center justify-between gap-2">
            <p className="text-[13px] font-medium" aria-live="polite">
              {error ? (
                <span className="text-danger">{error}</span>
              ) : last ? (
                <>
                  {last.label} ·{" "}
                  <button type="button" className="font-semibold text-accent" onClick={undo}>
                    Undo
                  </button>
                </>
              ) : (
                `${picked.size} selected`
              )}
            </p>
            <button
              type="button"
              className="tap -my-1.5 rounded-lg px-2 text-[13px] font-medium text-accent active:bg-sunk"
              onClick={() => setPicked(all ? new Set() : new Set(items.map((i) => i.id)))}
            >
              {all ? "Select none" : `Select all ${items.length}`}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={none}
              onClick={() => apply("work")}
              className={`btn-primary px-2 ${flat}`}
            >
              {WEAR_TYPE_LABELS.work}
            </button>
            <button
              type="button"
              disabled={none}
              onClick={() => apply("anytime")}
              className={`btn-ghost px-2 ${flat}`}
            >
              {WEAR_TYPE_LABELS.anytime}
            </button>
          </div>
          <button
            type="button"
            disabled={none}
            onClick={() => apply(null)}
            className="tap w-full text-[13px] font-medium text-muted active:opacity-60 disabled:opacity-40"
          >
            Reset to Not for work
          </button>
        </div>
      </StickyAction>
    </>
  );
}
