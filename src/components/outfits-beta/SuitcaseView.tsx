"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Sheet from "@/components/Sheet";
import OutfitBoard from "@/components/OutfitBoard";
import LookCard from "./LookCard";
import DaySheet from "./DaySheet";
import { imageUrl } from "@/lib/images/url";
import { lookMeta, type BetaLook } from "@/lib/outfits/beta";
import { dayLabel, groupByDay } from "@/lib/outfits/days";

export interface PackGroup {
  label: string;
  pieces: { itemId: string; name: string; brand: string | null; imageId: string | null; looks: number }[];
}

/**
 * Inside a suitcase: Looks | Pack list.
 *
 * The URL holds which one (`?view=pack`), changed with replaceState, so a
 * toggle never waits on a server round trip and Back returns to the same side.
 */
export default function SuitcaseView({
  suitcaseId,
  looks,
  allLooks,
  suitcaseNames,
  groups,
  packed: initialPacked,
  days: initialDays,
}: {
  suitcaseId: string;
  looks: BetaLook[];
  allLooks: BetaLook[];
  suitcaseNames: Record<string, string>;
  groups: PackGroup[];
  packed: string[];
  /** outfit id → YYYY-MM-DD, for the looks that have a day. */
  days: Record<string, string>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const view = useSearchParams().get("view") === "pack" ? "pack" : "looks";
  // `null`, not `window.history.state`: handed its own state back, Next takes
  // the call for its own and keeps the OLD url, which the next refresh and
  // the browser's Back then restore.
  const setView = (next: "looks" | "pack") =>
    window.history.replaceState(null, "", next === "pack" ? `${pathname}?view=pack` : pathname);
  const [days, setDays] = useState(initialDays);
  const [dayFor, setDayFor] = useState<BetaLook | null>(null);
  const [packed, setPacked] = useState(() => new Set(initialPacked));
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      // So the browser's Back to this page does not replay the old ticks.
      router.refresh();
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

  /** Moves the look at once, and puts it back if the save fails. */
  async function plan(look: BetaLook, day: string | null) {
    setDayFor(null);
    const before = days[look.id] ?? null;
    if (day === before) return;
    const place = (to: string | null) =>
      setDays((d) => {
        const copy = { ...d };
        if (to) copy[look.id] = to;
        else delete copy[look.id];
        return copy;
      });
    setError(null);
    place(day);
    try {
      const res = await fetch(`/api/suitcases/${suitcaseId}/days`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outfitId: look.id, day }),
      });
      if (!res.ok) throw new Error();
      // So the browser's Back to this page does not replay the old plan.
      router.refresh();
    } catch {
      place(before);
      setError(`The day for “${look.name}” did not save. Try again.`);
    }
  }

  const groupsByDay = groupByDay(looks, days);
  const anyDay = groupsByDay.some((g) => g.day !== null);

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
          Pack list
          {total > 0 && (
            <span className="font-normal tabular-nums opacity-60">
              <span data-testid="pack-count">
                {done}/{total}
              </span>{" "}
              packed
            </span>
          )}
        </button>
      </div>

      {view === "looks" ? (
        looks.length === 0 ? (
          <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center" data-testid="suitcase-empty">
            <p className="text-[15px] font-medium">Nothing in this suitcase yet.</p>
            <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
              Add saved looks here, or tap Add to suitcase on any look.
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
              className="btn-ghost mt-3 w-full text-accent"
              data-testid="add-looks"
            >
              Add or remove looks
            </button>
            {error && (
              <p className="mt-3 text-[13px] text-danger" role="alert">
                {error}
              </p>
            )}
            {groupsByDay.map((g) => (
              <section key={g.day ?? "none"} className="mt-4" data-testid="day-group" data-day={g.day ?? ""}>
                {/* No headings until something has a day: "No day yet" over
                    every look would be a label on the default case. */}
                {anyDay && (
                  <h2 className={`mb-2 text-[15px] font-semibold ${g.day ? "" : "text-muted"}`}>
                    {g.day ? dayLabel(g.day) : "No day yet"}
                  </h2>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {g.looks.map((look) => (
                    <LookCard
                      key={look.id}
                      look={look}
                      href={`/outfits/${look.id}?back=${encodeURIComponent(`/outfits/suitcases/${suitcaseId}`)}`}
                      suitcaseNames={suitcaseNames}
                      footer={
                        <button
                          type="button"
                          onClick={() => setDayFor(look)}
                          aria-label={`${g.day ? "Change day" : "Pick a day"} for ${look.name}`}
                          className="flex min-h-11 w-full items-center gap-2 px-3 text-[14px] font-medium text-accent active:opacity-60"
                          data-testid="pick-day"
                          data-look-id={look.id}
                        >
                          <CalendarIcon />
                          {g.day ? "Change day" : "Pick a day"}
                        </button>
                      }
                    />
                  ))}
                </div>
              </section>
            ))}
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
        onSaved={(ids) =>
          // A look taken out loses its day on the server; forget it here too,
          // or adding it back would show a day that is no longer stored.
          setDays((d) => Object.fromEntries(Object.entries(d).filter(([id]) => ids.has(id))))
        }
      />
      )}

      {dayFor && (
        <DaySheet
          lookName={dayFor.name}
          day={days[dayFor.id] ?? null}
          planned={looks.flatMap((l) => (l.id !== dayFor.id && days[l.id] ? [days[l.id]] : []))}
          onPick={(day) => void plan(dayFor, day)}
          onClose={() => setDayFor(null)}
        />
      )}
    </div>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </svg>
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
  onSaved,
}: {
  suitcaseId: string;
  allLooks: BetaLook[];
  current: string[];
  onClose: () => void;
  onSaved: (ids: Set<string>) => void;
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
      onSaved(picked);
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
