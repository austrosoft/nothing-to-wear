"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ItemPicker from "@/components/ItemPicker";
import OutfitBoard from "@/components/OutfitBoard";
import SlotTray, { emptySlots, type SlotFill } from "@/components/SlotTray";
import type { Item } from "@/lib/items/repo";
import type { Outfit } from "@/lib/outfits/repo";
import type { BoardItem } from "@/lib/render/types";
import { MULTI_SLOTS, OUTFIT_SLOTS, type OutfitSlot } from "@/lib/taxonomy";

/** Just enough of a saved look to offer it as "carry on editing this". */
export interface RecentLook {
  id: string;
  name: string;
  occasion: string | null;
  pieces: number;
}

interface Props {
  /** Present when the page was opened as `/build?outfit=<id>`. */
  outfit: Outfit | null;
  recent: RecentLook[];
}

/** Which pieces name a look, in the order they'd be said out loud. */
const NAME_PRIORITY: OutfitSlot[] = ["dress", "top", "bottom", "outerwear", "shoes"];

type SaveState = "idle" | "saving" | "saved" | "error";

export default function OutfitBuilder({ outfit, recent }: Props) {
  const router = useRouter();

  const [outfitId, setOutfitId] = useState<string | null>(outfit?.id ?? null);
  const [slots, setSlots] = useState<SlotFill>(() => fillFrom(outfit));
  const [name, setName] = useState(outfit?.name ?? "");
  const [occasion, setOccasion] = useState(outfit?.occasion ?? "");
  const [note, setNote] = useState(outfit?.notes ?? "");
  const [wearCount, setWearCount] = useState(outfit?.wearCount ?? 0);
  const [looks, setLooks] = useState<RecentLook[]>(recent);

  const [picker, setPicker] = useState<{ open: boolean; slot: OutfitSlot | null }>({
    open: false,
    slot: null,
  });
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);

  // Per-piece style notes ("sleeves rolled") are the stylist's to write and
  // nobody's to lose: carried through an edit even though the builder has no
  // field for them yet.
  const [styleNotes] = useState<Record<string, string | null>>(() =>
    Object.fromEntries((outfit?.pieces ?? []).map((p) => [p.itemId, p.styleNote ?? null])),
  );

  const chosen = useMemo(() => OUTFIT_SLOTS.flatMap((slot) => slots[slot]), [slots]);

  const boardItems = useMemo<BoardItem[]>(
    () =>
      OUTFIT_SLOTS.flatMap((slot) =>
        slots[slot].map((item) => ({
          itemId: item.id,
          imageId: item.primaryImageId ?? item.imageIds[0] ?? null,
          slot,
          name: item.name,
          styleNote: styleNotes[item.id] ?? null,
        })),
      ),
    [slots, styleNotes],
  );

  const suggestedName = useMemo(() => {
    const parts = NAME_PRIORITY.flatMap((slot) => slots[slot].map((i) => i.name)).slice(0, 2);
    return parts.length ? parts.join(" + ") : "New look";
  }, [slots]);

  const add = useCallback((item: Item, slot: OutfitSlot) => {
    setState("idle");
    setSlots((current) => {
      const next = { ...current };
      // A garment can only be in an outfit once — moving it into a slot takes
      // it out of whichever slot it was in before.
      for (const other of OUTFIT_SLOTS) {
        if (other !== slot) next[other] = current[other].filter((i) => i.id !== item.id);
      }
      next[slot] = MULTI_SLOTS.has(slot)
        ? current[slot].some((i) => i.id === item.id)
          ? current[slot]
          : [...current[slot], item]
        : [item];
      return next;
    });
  }, []);

  const removeFrom = useCallback((slot: OutfitSlot, itemId: string) => {
    setState("idle");
    setSlots((current) => ({ ...current, [slot]: current[slot].filter((i) => i.id !== itemId) }));
  }, []);

  const removeEverywhere = useCallback((item: Item) => {
    setState("idle");
    setSlots((current) => {
      const next = { ...current };
      for (const slot of OUTFIT_SLOTS) next[slot] = current[slot].filter((i) => i.id !== item.id);
      return next;
    });
  }, []);

  const openPicker = useCallback((slot: OutfitSlot | null) => {
    setPicker({ open: true, slot });
  }, []);

  const handlePick = useCallback(
    (item: Item, slot: OutfitSlot) => {
      add(item, slot);
      // A slot that holds one piece is finished the moment you fill it; a slot
      // that holds several keeps the sheet open so you can stack them up.
      if (!MULTI_SLOTS.has(slot)) setPicker({ open: false, slot: null });
    },
    [add],
  );

  async function save() {
    setState("saving");
    setError(null);

    const body = {
      name: name.trim() || suggestedName,
      occasion: occasion.trim() || null,
      notes: note.trim() || null,
      pieces: OUTFIT_SLOTS.flatMap((slot) =>
        slots[slot].map((item) => ({
          itemId: item.id,
          slot,
          styleNote: styleNotes[item.id] ?? null,
        })),
      ).map((piece, index) => ({ ...piece, sortOrder: index })),
    };

    try {
      const saved = await send<Outfit>(
        outfitId ? `/api/outfits/${outfitId}` : "/api/outfits",
        outfitId ? "PATCH" : "POST",
        outfitId ? body : { ...body, source: "manual" as const },
      );

      if (!outfitId) {
        setOutfitId(saved.id);
        // Fix the address bar so a refresh or a shared link reopens this look,
        // without a navigation that would throw away the page's state.
        window.history.replaceState(null, "", `/build?outfit=${saved.id}`);
      }
      setName(saved.name);
      setLooks((current) => [
        { id: saved.id, name: saved.name, occasion: saved.occasion, pieces: saved.pieces.length },
        ...current.filter((l) => l.id !== saved.id),
      ]);
      setState("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this look.");
      setState("error");
    }
  }

  async function wearIt() {
    if (!outfitId) return;
    try {
      const saved = await send<Outfit>(`/api/outfits/${outfitId}`, "PATCH", { worn: true });
      setWearCount(saved.wearCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record that.");
      setState("error");
    }
  }

  async function discard() {
    if (!outfitId) return;
    if (!window.confirm("Delete this look? The garments stay in your closet.")) return;
    try {
      await send(`/api/outfits/${outfitId}`, "DELETE");
      router.replace("/build");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this look.");
      setState("error");
    }
  }

  const empty = chosen.length === 0;
  const dressClash =
    slots.dress.length > 0 && (slots.top.length > 0 || slots.bottom.length > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {outfitId ? "Edit look" : "Mix & match"}
        </h1>
        <p className="text-sm text-muted">
          {empty ? "Build an outfit piece by piece." : `${chosen.length} in this look`}
        </p>
        <Link href="/closet" className="ml-auto text-sm text-muted hover:text-ink">
          Closet
        </Link>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="lg:sticky lg:top-20 lg:self-start">
          {empty ? (
            <div className="card flex aspect-[3/4] flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-sm text-muted">
                Your look appears here as you add pieces.
              </p>
              <button className="btn-primary" onClick={() => openPicker(null)}>
                Search your closet
              </button>
            </div>
          ) : (
            <OutfitBoard items={boardItems} />
          )}
        </div>

        <div className="space-y-4">
          <div className="flex gap-2">
            <button className="btn-primary flex-1 sm:flex-none" onClick={() => openPicker(null)}>
              Search your closet
            </button>
            {!empty && (
              <button className="btn-ghost" onClick={() => setSlots(emptySlots())}>
                Clear
              </button>
            )}
          </div>

          {dressClash && (
            <p className="card flex flex-wrap items-center gap-2 px-3 py-2 text-sm text-muted">
              A dress stands in for a top and a bottom — those two won&apos;t show on the board.
              <button
                className="font-medium text-accent"
                onClick={() =>
                  setSlots((current) => ({ ...current, top: [], bottom: [] }))
                }
              >
                Take them out
              </button>
            </p>
          )}

          <SlotTray slots={slots} onOpenSlot={openPicker} onRemove={removeFrom} />

          <div className="card space-y-3 p-4">
            <div>
              <label className="label" htmlFor="outfit-name">
                Name
              </label>
              <input
                id="outfit-name"
                className="field"
                value={name}
                placeholder={suggestedName}
                onChange={(e) => {
                  setName(e.target.value);
                  setState("idle");
                }}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="outfit-occasion">
                  Occasion
                </label>
                <input
                  id="outfit-occasion"
                  className="field"
                  value={occasion}
                  placeholder="dinner, work, a long flight…"
                  onChange={(e) => setOccasion(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="outfit-note">
                  Note
                </label>
                <input
                  id="outfit-note"
                  className="field"
                  value={note}
                  placeholder="sleeves rolled, belt tucked…"
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                className="btn-primary"
                disabled={empty || state === "saving"}
                onClick={save}
              >
                {state === "saving" ? "Saving…" : outfitId ? "Save changes" : "Save look"}
              </button>

              {outfitId && (
                <>
                  <button className="btn-ghost" onClick={wearIt}>
                    Wore it today
                  </button>
                  <button className="btn-ghost text-danger" onClick={discard}>
                    Delete
                  </button>
                </>
              )}

              {state === "saved" && <span className="text-sm text-muted">Saved.</span>}
              {wearCount > 0 && (
                <span className="text-sm text-muted">
                  Worn {wearCount} {wearCount === 1 ? "time" : "times"}
                </span>
              )}
            </div>

            {error && <p className="text-sm text-danger">{error}</p>}
          </div>

          {looks.length > 0 && (
            <div className="space-y-2">
              <p className="label mb-0">Saved looks</p>
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                {looks.map((look) => (
                  <Link
                    key={look.id}
                    href={`/build?outfit=${look.id}`}
                    className={`card shrink-0 px-3 py-2 text-sm hover:bg-sunk ${
                      look.id === outfitId ? "border-accent" : ""
                    }`}
                  >
                    <span className="block max-w-40 truncate font-medium">{look.name}</span>
                    <span className="block text-xs text-muted">
                      {look.occasion ?? `${look.pieces} pieces`}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <ItemPicker
        open={picker.open}
        slot={picker.slot}
        selectedIds={chosen.map((i) => i.id)}
        onSlotChange={(slot) => setPicker({ open: true, slot })}
        onPick={handlePick}
        onUnpick={removeEverywhere}
        onClose={() => setPicker({ open: false, slot: null })}
      />
    </div>
  );
}

function fillFrom(outfit: Outfit | null): SlotFill {
  const slots = emptySlots();
  for (const piece of outfit?.pieces ?? []) {
    if (!slots[piece.slot]) continue;
    slots[piece.slot] = MULTI_SLOTS.has(piece.slot)
      ? [...slots[piece.slot], piece.item]
      : [piece.item];
  }
  return slots;
}

/** Unwraps the `{ ok, data }` envelope every API route returns. */
async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload.data as T;
}
