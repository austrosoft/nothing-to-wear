"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Sheet from "@/components/Sheet";
import OutfitBoard from "@/components/OutfitBoard";
import LookCard from "./LookCard";
import { imageUrl } from "@/lib/images/url";
import { lookMeta, type BetaLook } from "@/lib/outfits/beta";

export interface PackGroup {
  label: string;
  pieces: { itemId: string; name: string; brand: string | null; imageId: string | null; looks: number }[];
}

/**
 * Inside a suitcase: Looks | Pack list.
 *
 * The toggle is state with the URL kept in step (replaceState), so the pack
 * count in it moves with every tick instead of waiting on a server round trip.
 */
export default function SuitcaseView({
  suitcaseId,
  looks,
  allLooks,
  suitcaseNames,
  groups,
  packed: initialPacked,
  initialView,
}: {
  suitcaseId: string;
  looks: BetaLook[];
  allLooks: BetaLook[];
  suitcaseNames: Record<string, string>;
  groups: PackGroup[];
  packed: string[];
  initialView: "looks" | "pack";
}) {
  const [view, setView] = useState(initialView);
  const [packed, setPacked] = useState(() => new Set(initialPacked));
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const url = `${window.location.pathname}${view === "pack" ? "?view=pack" : ""}`;
    if (url !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, "", url);
    }
  }, [view]);

  const total = groups.reduce((n, g) => n + g.pieces.length, 0);
  const done = groups.reduce((n, g) => n + g.pieces.filter((p) => packed.has(p.itemId)).length, 0);

  async function tick(itemId: string) {
    const next = !packed.has(itemId);
    setError(null);
    setPacked((s) => {
      const copy = new Set(s);
      if (next) copy.add(itemId);
      else copy.delete(itemId);
      return copy;
    });
    try {
      const res = await fetch(`/api/suitcases/${suitcaseId}/packed`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId, packed: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      // Put the tick back the way the server has it, and say so beside it.
      setPacked((s) => {
        const copy = new Set(s);
        if (next) copy.delete(itemId);
        else copy.add(itemId);
        return copy;
      });
      setError("That tick did not save. Try again.");
    }
  }

  const seg = (on: boolean) =>
    `flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[14px] font-medium transition-colors ${
      on
        ? "bg-raised font-semibold text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.06)]"
        : "text-muted active:bg-surface"
    }`;

  return (
    <div>
      <div className="flex gap-1 rounded-2xl bg-sunk p-1" role="tablist" aria-label="Looks or pack list">
        <button type="button" role="tab" aria-selected={view === "looks"} onClick={() => setView("looks")} className={seg(view === "looks")}>
          Looks <span className="font-normal tabular-nums opacity-60">{looks.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "pack"}
          onClick={() => setView("pack")}
          className={seg(view === "pack")}
          data-testid="tab-pack"
        >
          Pack list{" "}
          <span className="font-normal tabular-nums opacity-60" data-testid="pack-count">
            {done}/{total}
          </span>
        </button>
      </div>

      {view === "looks" ? (
        looks.length === 0 ? (
          <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center" data-testid="suitcase-empty">
            <p className="text-[15px] font-medium">Nothing in this suitcase yet.</p>
            <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
              Pick the looks that go in it. The pack list builds itself from their pieces.
            </p>
            <button type="button" onClick={() => setAdding(true)} className="btn-block mt-1 max-w-[17rem]" data-testid="add-looks">
              Add looks
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="btn-ghost mt-3 w-full"
              data-testid="add-looks"
            >
              Add or remove looks
            </button>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {looks.map((look) => (
                <LookCard
                  key={look.id}
                  look={look}
                  href={`/outfits/${look.id}?back=${encodeURIComponent(`/outfits/suitcases/${suitcaseId}`)}`}
                  suitcaseNames={suitcaseNames}
                />
              ))}
            </div>
          </>
        )
      ) : total === 0 ? (
        <div className="card mt-3 px-6 py-10 text-center text-[13px] leading-relaxed text-muted">
          Add looks and their pieces appear here, once each, ready to tick off.
        </div>
      ) : (
        <div data-testid="pack-list">
          {error && (
            <p className="mt-3 text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
          {groups.map((g) => (
            <section key={g.label} className="mt-4">
              <p className="label">{g.label}</p>
              <ul className="divide-y divide-edge border-b border-edge">
                {g.pieces.map((p) => {
                  const on = packed.has(p.itemId);
                  return (
                    <li key={p.itemId}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => tick(p.itemId)}
                        className="flex min-h-11 w-full items-center gap-3 py-2 text-left active:opacity-70"
                        data-testid="pack-item"
                        data-item-id={p.itemId}
                      >
                        <div className="cutout-bg size-12 shrink-0 overflow-hidden rounded-xl">
                          {p.imageId && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={imageUrl(p.imageId, "chip")} alt="" loading="lazy" className={`size-full object-contain p-1 ${on ? "opacity-50" : ""}`} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-[15px] leading-tight ${on ? "text-muted line-through" : ""}`}>{p.name}</p>
                          <p className="mt-0.5 truncate text-[12px] text-muted">
                            {[p.brand, `in ${p.looks} ${p.looks === 1 ? "look" : "looks"}`].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <Tick on={on} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {adding && (
      <AddLooksSheet
        suitcaseId={suitcaseId}
        allLooks={allLooks}
        current={looks.map((l) => l.id)}
        onClose={() => setAdding(false)}
      />
      )}
    </div>
  );
}

export function Tick({ on }: { on: boolean }) {
  return (
    <span
      className={`flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
        on ? "border-accent bg-accent/10 text-accent" : "border-edge"
      }`}
      aria-hidden
    >
      {on && (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12 5 5 9-10" />
        </svg>
      )}
    </span>
  );
}

/**
 * Which looks are in this suitcase, as one multi-select. Nothing is written
 * until Done, so the scrim means "never mind". Mounted only while open, so
 * its ticks start from what is in the suitcase now.
 */
function AddLooksSheet({
  suitcaseId,
  allLooks,
  current,
  onClose,
}: {
  suitcaseId: string;
  allLooks: BetaLook[];
  current: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed = picked.size !== current.length || current.some((id) => !picked.has(id));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/suitcases/${suitcaseId}/outfits`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outfitIds: [...picked] }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      label="Looks in this suitcase"
      onClose={onClose}
      head={
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold">Add looks</h2>
          <button type="button" onClick={onClose} className="tap -mr-2 px-2 text-[15px] text-muted active:opacity-60">
            Cancel
          </button>
        </div>
      }
    >
      <div data-testid="add-looks-sheet">
        {allLooks.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-muted">No saved looks yet. Save one from the stylist or Mix &amp; match.</p>
        ) : (
          <ul className="divide-y divide-edge">
            {allLooks.map((look) => {
              const on = picked.has(look.id);
              return (
                <li key={look.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() =>
                      setPicked((s) => {
                        const copy = new Set(s);
                        if (on) copy.delete(look.id);
                        else copy.add(look.id);
                        return copy;
                      })
                    }
                    className="flex min-h-11 w-full items-center gap-3 py-2 text-left active:opacity-70"
                    data-testid="add-look-row"
                    data-look-id={look.id}
                  >
                    <div className="w-12 shrink-0">
                      <OutfitBoard
                        variant="chip"
                        className="rounded-lg"
                        items={look.pieces.map((p) => ({ itemId: p.itemId, imageId: p.imageId, slot: p.slot, layer: p.layer, name: p.name }))}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] leading-tight">{look.name}</p>
                      <p className="mt-0.5 truncate text-[12px] text-muted">{lookMeta(look)}</p>
                    </div>
                    <Tick on={on} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="sticky bottom-0 -mx-4 mt-4 border-t border-edge bg-canvas px-4 pt-4">
          {error && <p className="mb-2 text-[13px] text-danger">{error}</p>}
          <button type="button" onClick={save} disabled={busy || !changed} className="btn-block min-h-[52px]" data-testid="add-looks-done">
            {busy ? "Saving…" : `Done · ${picked.size} ${picked.size === 1 ? "look" : "looks"}`}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
