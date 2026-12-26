"use client";

import LongText, { ShortText } from "@/components/LongText";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ItemPicker from "@/components/ItemPicker";
import OutfitBoard from "@/components/OutfitBoard";
import AddToSuitcase from "@/components/outfits-beta/AddToSuitcase";
import Sheet from "@/components/Sheet";
import SlotTray, { emptySlots, type SlotFill } from "@/components/SlotTray";
import { imageUrl } from "@/lib/images/url";
import type { Item } from "@/lib/items/repo";
import type { Outfit } from "@/lib/outfits/repo";
import type { BoardItem } from "@/lib/render/types";
import { PageHeader, Screen } from "@/components/PageHeader";
import { MULTI_SLOTS, OUTFIT_SLOTS, slotLimit, type OutfitSlot } from "@/lib/taxonomy";
import { lookSignature, stylistKeepHref } from "@/lib/ai/stylist-alpha-types";
import { DeleteOutfitSheet } from "@/components/OutfitArchive";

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

/**
 * Mix & match on a 430x932 screen.
 *
 * The screen you land on is the slot tray, not a picture frame. An empty board
 * is a picture of nothing, and the old layout spent a whole screen on it before
 * you could reach a single slot; here the board only exists once there is
 * something to draw, and even then it starts as a 60px strip you can open.
 * One "search your closet" button, not two. The name/occasion/note fields live
 * behind the header's Save action, because you write them once and stare at the
 * garments the rest of the time.
 */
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
  const [saveOpen, setSaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Once there are pieces the board is the point, so it opens with them; the
  // strip stays as the way to fold it away and get the tray back.
  const [boardOpen, setBoardOpen] = useState(true);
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

  const closePicker = useCallback(() => setPicker({ open: false, slot: null }), []);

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
      setSaveOpen(false);
      // Editing a saved look: its own page is where the change (and any new
      // description) is read, so that is where Save lands.
      if (outfit) {
        router.push(`/outfits/${saved.id}`);
        router.refresh();
      }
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
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record that.");
      setState("error");
    }
  }

  // The in-page confirm (outfit-edit-01), not `window.confirm`: the same
  // sheet the outfit page uses, saying the wear history goes with it.
  function discard() {
    if (!outfitId) return;
    setSaveOpen(false);
    setDeleteOpen(true);
  }

  /*
   * Editing a look that has a "Why this works" re-describes it on save
   * (outfit-edit-01) — a model call the save waits for, so the button says
   * so rather than sitting on "Saving…" for three seconds.
   */
  const originalSet = useMemo(() => (outfit ? lookSignature(outfit.pieces) : null), [outfit]);
  const rewrites =
    Boolean(outfit?.rationale) && originalSet !== null && lookSignature(chosen.map((i) => ({ itemId: i.id }))) !== originalSet;

  const empty = chosen.length === 0;
  const dressClash = slots.dress.length > 0 && (slots.top.length > 0 || slots.bottom.length > 0);

  return (
    <>
      <PageHeader
        title={outfitId ? "Edit look" : "Mix & match"}
        subtitle={
          empty
            ? "Tap a slot to fill it"
            : `${chosen.length} ${chosen.length === 1 ? "piece" : "pieces"}${
                wearCount > 0 ? ` · worn ${wearCount}×` : ""
              }`
        }
        back={
          outfit
            ? { href: `/outfits/${outfit.id}`, label: "Back to the look" }
            : outfitId
              ? { href: "/outfits", label: "Back to outfits" }
              : undefined
        }
        action={
          !empty && (
            <button
              className="tap -mr-2 shrink-0 px-2 text-[15px] font-semibold text-accent disabled:opacity-40"
              onClick={() => setSaveOpen(true)}
              disabled={state === "saving"}
            >
              {state === "saving" ? "Saving…" : state === "saved" ? "Saved ✓" : "Save"}
            </button>
          )
        }
      />

      <Screen>
        <button className="btn-block" onClick={() => openPicker(null)}>
          <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          Search your closet
        </button>

        {!empty && (
          <BoardStrip
            items={boardItems}
            thumbs={chosen}
            open={boardOpen}
            onToggle={() => setBoardOpen((v) => !v)}
            onClear={() => {
              setSlots(emptySlots());
              setState("idle");
            }}
          />
        )}

        {dressClash && (
          <p className="card mt-2.5 flex items-center gap-2 px-3 py-2 text-[13px] leading-snug text-muted">
            <span className="min-w-0 flex-1">
              A dress stands in for a top and a bottom — those won&apos;t show.
            </span>
            <button
              className="tap shrink-0 px-1 text-[13px] font-semibold text-accent"
              onClick={() => setSlots((current) => ({ ...current, top: [], bottom: [] }))}
            >
              Take them out
            </button>
          </p>
        )}

        {/* Just saved: what a saved look is usually for next, a trip. */}
        {!empty && outfitId && state === "saved" && (
          <div className="mt-2.5 flex items-center gap-3" data-testid="build-saved">
            <p className="min-w-0 flex-1 truncate text-[13px] text-muted">
              Saved as <span className="font-medium text-ink">{name}</span>
            </p>
            <div className="flex max-w-[60%] shrink-0">
              <AddToSuitcase key={outfitId} outfitId={outfitId} />
            </div>
          </div>
        )}

        {!empty && <CompleteLook ids={chosen.map((i) => i.id)} full={boardIsFull(slots)} />}

        <div className="mt-3">
          <SlotTray slots={slots} onOpenSlot={openPicker} onRemove={removeFrom} />
        </div>

        {looks.length > 0 && (
          <div className="mt-5">
            <p className="label">Saved looks</p>
            <div className="scroll-row py-0.5">
              {looks.map((look) => (
                <Link
                  key={look.id}
                  href={`/build?outfit=${look.id}`}
                  className={`chip ${look.id === outfitId ? "chip-on" : ""}`}
                >
                  <span className="max-w-44 truncate">{look.name}</span>
                  <span className="ml-1.5 opacity-60">{look.pieces}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </Screen>

      <ItemPicker
        open={picker.open}
        slot={picker.slot}
        selectedIds={chosen.map((i) => i.id)}
        onSlotChange={(slot) => setPicker({ open: true, slot })}
        onPick={handlePick}
        onUnpick={removeEverywhere}
        onClose={closePicker}
      />

      <Sheet
        open={saveOpen}
        label={outfitId ? "Save changes to this look" : "Save this look"}
        onClose={() => setSaveOpen(false)}
        head={
          <div className="flex items-center gap-3">
            <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight">
              {outfitId ? "Edit details" : "Save this look"}
            </h2>
            <button
              className="tap -mr-2 px-2 text-[15px] font-medium text-muted"
              onClick={() => setSaveOpen(false)}
            >
              Cancel
            </button>
          </div>
        }
      >
        <div className="space-y-3 pt-1">
          {/* All three on their own screen. The note is the one that routinely
              runs past a line, but a name and an occasion still raise a keyboard
              over the board you are naming — and one behaviour everywhere beats
              a rule with exceptions. Back accepts into the form; Save commits. */}
          <ShortText
            id="outfit-name"
            label="Name"
            value={name}
            placeholder={suggestedName}
            onChange={(v) => {
              setName(v);
              setState("idle");
            }}
          />

          <ShortText
            id="outfit-occasion"
            label="Occasion"
            value={occasion}
            placeholder="dinner, work, a long flight…"
            autoCapitalize="none"
            onChange={setOccasion}
          />

          <LongText
            id="outfit-note"
            label="Note"
            value={note}
            placeholder="sleeves rolled, belt tucked…"
            onChange={setNote}
          />

          {error && <p className="text-[13px] text-danger">{error}</p>}

          <button className="btn-block" disabled={empty || state === "saving"} onClick={save}>
            {state === "saving"
              ? rewrites
                ? "Saving · rewriting why it works…"
                : "Saving…"
              : outfitId
                ? "Save changes"
                : "Save look"}
          </button>

          {outfitId && (
            <div className="flex gap-2">
              <button className="btn-ghost flex-1" onClick={wearIt}>
                {wearCount > 0 ? `Worn ${wearCount}×` : "Wore it today"}
              </button>
              <button className="btn-ghost flex-1 text-danger" onClick={discard}>
                Get rid of
              </button>
            </div>
          )}
        </div>
      </Sheet>

      {outfitId && <DeleteOutfitSheet id={outfitId} open={deleteOpen} onClose={() => setDeleteOpen(false)} />}
    </>
  );
}

/**
 * The board, earning its space.
 *
 * Collapsed it is a 60px row: the pieces as overlapping cutouts, a count, and a
 * chevron. Opened it draws the real flat-lay, capped at 16rem wide so a 3:4
 * board can't run past the fold on a 932px screen.
 */
function BoardStrip({
  items,
  thumbs,
  open,
  onToggle,
  onClear,
}: {
  items: BoardItem[];
  thumbs: Item[];
  open: boolean;
  onToggle: () => void;
  onClear: () => void;
}) {
  return (
    <div className="card mt-2.5 overflow-hidden">
      <div className="flex items-center gap-1 pl-2.5 pr-1">
        <button
          onClick={onToggle}
          aria-expanded={open}
          className="tap flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="flex shrink-0 -space-x-2">
            {thumbs.slice(0, 4).map((item) => {
              const imageId = item.primaryImageId ?? item.imageIds[0];
              return (
                <span
                  key={item.id}
                  className="cutout-bg size-7 overflow-hidden rounded-full ring-2 ring-[var(--surface)]"
                >
                  {imageId ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imageUrl(imageId, "card")} alt="" className="size-full object-contain" />
                  ) : null}
                </span>
              );
            })}
          </span>
          <span className="truncate text-[13px] font-medium">
            {open ? "Hide the board" : "See the board"}
          </span>
          <svg
            viewBox="0 0 24 24"
            className={`size-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        <button onClick={onClear} className="tap shrink-0 px-2 text-[13px] font-medium text-muted">
          Clear
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3">
          <OutfitBoard items={items} className="mx-auto max-w-[16rem]" />
        </div>
      )}
    </div>
  );
}

/**
 * complete-01: "you add one, two or three pieces, then ask the AI how to
 * complete the look". It opens THE stylist with these pieces kept — the
 * builder grows no prompt of its own. Tinted, never the solid fill: Search
 * your closet stays this screen's one solid action. Hidden on an empty board
 * (nothing to build around yet), greyed with the reason when there is no slot
 * left for the stylist to fill.
 */
function CompleteLook({ ids, full }: { ids: string[]; full: boolean }) {
  const look =
    "flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-[15px] font-semibold";
  if (full) {
    return (
      <div className="mt-2.5" data-testid="complete-look-full">
        <button type="button" disabled aria-describedby="complete-look-why" className={`${look} bg-sunk text-muted`}>
          <span aria-hidden>✦</span> Complete this look
        </button>
        <p id="complete-look-why" className="mt-1.5 text-center text-[13px] text-muted">
          This look has every piece it needs. Take one out to get ideas.
        </p>
      </div>
    );
  }
  return (
    <Link
      href={stylistKeepHref(ids)}
      data-testid="complete-look"
      className={`${look} mt-2.5 bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-accent active:opacity-70`}
    >
      <span aria-hidden>✦</span> Complete this look
    </Link>
  );
}

/** No slot left for the stylist to add to. A dress covers top and bottom, and
 *  a top and bottom cover the dress — the same rule the tray dims by. */
function boardIsFull(slots: SlotFill): boolean {
  const has = (slot: OutfitSlot) => slots[slot].length > 0;
  const body = has("dress") || (has("top") && has("bottom"));
  return body && OUTFIT_SLOTS.filter((s) => !["top", "bottom", "dress"].includes(s)).every(has);
}

function fillFrom(outfit: Outfit | null): SlotFill {
  const slots = emptySlots();
  for (const piece of outfit?.pieces ?? []) {
    if (!slots[piece.slot]) continue;
    // Up to the slot's limit, so a look with layered tops (layer-01) opens
    // with BOTH — replacing here would drop a piece the moment she edits.
    slots[piece.slot] =
      slots[piece.slot].length < slotLimit(piece.slot) ? [...slots[piece.slot], piece.item] : [piece.item];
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
