"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/Sheet";
import { imageUrl } from "@/lib/images/url";
import { shrinkPersonPhoto } from "@/lib/images/shrink";
import type { LookPreview as Preview, LookPreviewState, PreviewResult } from "@/lib/ai/tryon-shared";

/**
 * "Preview how I look" (preview-01) — ONE control, drawn identically on the
 * stylist's look, on /outfits/[id] and so in the outfits beta (whose cards
 * open that page).
 *
 * Dominik: "Any outfit (either saved or generated) has a button to 'preview
 * how I look' which then saves it for future (you can always regenerate)" —
 * and then, on where it sits: "the clothes, the main part; how it looks on
 * you is kind of an added benefit". So it is SECONDARY everywhere:
 *
 *   - none yet: a tinted chip with its cost, among the look's actions;
 *   - waiting: a 96x128 tile in the same spot, animated, live seconds;
 *   - done: that tile with the picture ("On you"); a tap opens it full
 *     screen, where Regenerate and Change photo live.
 *
 * The garments stay the hero: nothing here is a big image pushing the clothes
 * down. Keyed server-side by the SET of garments, so the picture made on a
 * stylist look is the one the saved outfit shows.
 *
 * Client-safe: talks to `/api/try-on/preview` and `/api/try-on/photo` only.
 */

/** FAMILIAR's soft accent pill — an action, not a caption, and not THE button. */
const TINT_CHIP =
  "inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-3 text-[13px] font-semibold text-accent";

type Envelope<T> = { ok: true; data: T } | { ok: false; error: string };

export default function LookPreview({
  itemIds,
  lookName,
  initial,
  lead,
  disabled = false,
}: {
  itemIds: string[];
  /** For "Dressing you in <name>…" and the full-screen title. */
  lookName: string;
  /** Server-rendered state; omitted, it is fetched (the stylist's looks have no page of their own). */
  initial?: LookPreviewState;
  /** Other actions drawn first in the same row (the stylist's "Back to the three"). */
  lead?: React.ReactNode;
  disabled?: boolean;
}) {
  const sig = [...new Set(itemIds)].sort().join("+");
  const [state, setState] = useState<LookPreviewState | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [big, setBig] = useState(false);
  const tileRef = useRef<HTMLDivElement>(null);

  // The stylist's looks are not server pages: ask what is kept for this set.
  useEffect(() => {
    if (initial || !sig) return;
    let live = true;
    fetch(`/api/try-on/preview?items=${encodeURIComponent(sig.split("+").join(","))}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<Envelope<LookPreviewState>>)
      .then((b) => {
        if (live && b.ok) setState(b.data);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sig, initial]);

  // The live seconds counter while the picture is being made.
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  const generate = useCallback(
    async (regenerate: boolean) => {
      setError(null);
      setElapsed(0);
      setBusy(true);
      requestAnimationFrame(() => tileRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      try {
        const res = await fetch("/api/try-on/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ itemIds: sig.split("+"), regenerate }),
        });
        const body = (await res.json().catch(() => null)) as Envelope<PreviewResult> | null;
        if (!body) throw new Error(`The server answered ${res.status} with nothing readable.`);
        if (!body.ok) {
          // The photo went away elsewhere (the /try-on page): ask for one here.
          if (res.status === 400 && /photo of yourself/i.test(body.error)) {
            setState((s) => (s ? { ...s, hasPhoto: false } : s));
            setSheet(true);
          }
          throw new Error(body.error);
        }
        const d = body.data;
        const preview: Preview = { imageId: d.imageId, url: d.url, filled: d.filled, fromCurrentPhoto: d.fromCurrentPhoto };
        setState((s) => (s ? { ...s, preview, hasPhoto: true } : s));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [sig],
  );

  function start() {
    if (!state || busy || disabled) return;
    if (!state.hasPhoto) {
      setError(null);
      setSheet(true);
      return;
    }
    void generate(false);
  }

  /** Kept the moment it is chosen, then straight on into the picture. */
  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setSaving(true);
    try {
      const form = new FormData();
      form.set("photo", await shrinkPersonPhoto(file), "photo.jpg");
      const res = await fetch("/api/try-on/photo", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as Envelope<{ id: string }> | null;
      if (!body) throw new Error(`The server answered ${res.status} with nothing readable.`);
      if (!body.ok) throw new Error(body.error);
      setState((s) => (s ? { ...s, hasPhoto: true } : s));
      setSheet(false);
      void generate(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  // Full screen is a LAYER with a history entry, like LongText: the back
  // gesture closes it instead of leaving the look.
  useEffect(() => {
    if (!big) return;
    window.history.pushState({ lookPreview: sig }, "");
    const onPop = () => setBig(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") window.history.back();
    };
    window.addEventListener("popstate", onPop);
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [big, sig]);

  const preview = state?.preview ?? null;

  return (
    <div className="space-y-2" data-testid="look-preview">
      {/* The chip shares a row with the other small actions; the tile, once
          there is one, takes its own row so nothing beside it floats mid-height. */}
      {(lead || (!busy && !preview && state)) && (
        <div className="flex flex-wrap items-center gap-x-2">
          {lead}
          {!busy && !preview && state && (
            <button
              type="button"
              className="flex min-h-11 items-center active:opacity-70 disabled:opacity-50"
              onClick={start}
              disabled={disabled}
              data-testid="look-preview-go"
            >
              <span className={TINT_CHIP}>
                <PersonIcon /> Preview how I look · {state.estimate}
              </span>
            </button>
          )}
        </div>
      )}

      {busy ? (
        <div ref={tileRef} className="flex items-center gap-3" data-testid="look-preview-waiting">
          <WaitingTile />
          <div className="min-w-0">
            <p className="text-[13px] font-medium leading-snug" role="status" aria-live="polite">
              Dressing you in {lookName}…
            </p>
            <p className="mt-0.5 text-[12px] tabular-nums text-muted" data-testid="look-preview-seconds">
              {elapsed}s · usually about 6s
            </p>
          </div>
        </div>
      ) : preview ? (
        <div ref={tileRef} className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setBig(true)}
            className="relative h-32 w-24 shrink-0 overflow-hidden rounded-xl border border-edge bg-sunk active:opacity-80"
            aria-label={`See yourself in ${lookName}, full screen`}
            data-testid="look-preview-tile"
          >
            {/* `thumb` (500 wide) in a 96px box is 1.7x at 3x — inside 2x. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored rendition, sized for this box */}
            <img src={imageUrl(preview.imageId, "thumb")} alt="" className="size-full object-cover" />
          </button>
          <button type="button" onClick={() => setBig(true)} className="tap min-w-0 text-left active:opacity-70">
            <span className="block text-[13px] font-semibold">On you</span>
            <span className="mt-0.5 block text-[12px] text-accent">See it full size ›</span>
            {preview.filled.length > 0 && (
              <span className="mt-1 block text-[12px] leading-snug text-muted" data-testid="look-preview-filled">
                Filled in: {preview.filled.join(", ")}
              </span>
            )}
          </button>
        </div>
      ) : null}

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-edge bg-sunk px-3 py-2 text-[13px] leading-snug"
          data-testid="look-preview-error"
        >
          {error}
        </p>
      )}

      <Sheet
        open={sheet}
        label="A photo of you"
        onClose={() => setSheet(false)}
        head={<p className="text-[17px] font-semibold">A photo of you</p>}
      >
        <div className="space-y-3 pb-2" data-testid="look-preview-sheet">
          <p className="text-[14px] leading-relaxed" data-testid="look-preview-guidance">
            One photo, head to toe, facing the camera, arms slightly away from your body, plain wall, good light,
            fitted clothes.
          </p>
          {/* No `capture`: iOS then offers the library as well as the camera. */}
          <label className={`btn-block cursor-pointer ${saving ? "pointer-events-none opacity-60" : ""}`}>
            {saving ? "Saving…" : "Choose a photo"}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              data-testid="look-preview-photo"
              disabled={saving}
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <p className="text-[12px] text-muted">
            Kept on your account for next time, so you choose it once. Only you can see it.
          </p>
          {error && (
            <p role="alert" className="text-[13px]" data-testid="look-preview-sheet-error">
              {error}
            </p>
          )}
        </div>
      </Sheet>

      {big && preview && state && (
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-canvas"
          role="dialog"
          aria-label={`You in ${lookName}`}
          data-testid="look-preview-layer"
        >
          <div className="flex h-[52px] shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)]">
            <button
              type="button"
              aria-label="Back"
              onClick={() => window.history.back()}
              className="tap grid w-11 place-items-center text-[26px] leading-none text-accent active:opacity-70"
              data-testid="look-preview-back"
            >
              ‹
            </button>
            <p className="min-w-0 flex-1 truncate text-[17px] font-semibold">{lookName}</p>
          </div>
          <div className="min-h-0 flex-1 px-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- `full`, the full-bleed rendition */}
            <img
              src={preview.url}
              alt={`You in ${lookName}`}
              className="size-full rounded-2xl bg-sunk object-contain"
              data-testid="look-preview-big"
            />
          </div>
          <div className="shrink-0 space-y-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            {(preview.filled.length > 0 || !preview.fromCurrentPhoto) && (
              <p className="text-[12px] leading-snug text-muted">
                {preview.filled.length > 0 && <>Filled in: {preview.filled.join(", ")}. </>}
                {!preview.fromCurrentPhoto && "Made from an earlier photo of you."}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3">
              <button
                type="button"
                className="flex min-h-11 items-center active:opacity-70"
                data-testid="look-preview-regenerate"
                onClick={() => {
                  window.history.back();
                  void generate(true);
                }}
              >
                <span className={TINT_CHIP}>
                  <span aria-hidden>↻</span> Regenerate · {state.estimate}
                </span>
              </button>
              <Link href="/try-on" className="tap flex items-center px-1 text-[13px] text-muted underline-offset-2 active:opacity-70">
                Change photo
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The wait, in the tile the picture will land in: a figure that breathes and a sheen. */
function WaitingTile() {
  return (
    <div className="relative h-32 w-24 shrink-0 overflow-hidden rounded-xl border border-edge bg-sunk" aria-hidden>
      <svg viewBox="0 0 24 32" className="absolute inset-0 m-auto h-20 text-edge motion-safe:animate-pulse" fill="currentColor">
        <circle cx="12" cy="5" r="3.2" />
        <path d="M7.5 10h9l1.5 10h-3l-.5 11h-2.2l-.3-8-.3 8H9.5L9 20H6z" />
      </svg>
      <span className="absolute right-1.5 top-1.5 flex size-2.5">
        <span className="absolute inline-flex size-full rounded-full bg-accent opacity-60 motion-safe:animate-ping" />
        <span className="relative inline-flex size-2.5 rounded-full bg-accent" />
      </span>
      <div className="thinking-sweep pointer-events-none absolute inset-0" />
    </div>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="6" r="3" />
      <path d="M8 21v-6l-2-1 1.5-4.5h9L18 14l-2 1v6" />
    </svg>
  );
}
