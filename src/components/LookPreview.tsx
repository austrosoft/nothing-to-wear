"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/Sheet";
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
 * you is kind of an added benefit".
 *
 * Placed directly UNDER the clothes, the same width, labelled "On you" —
 * "clothes first then the area to see it on yourself" — and every state is
 * the same card:
 *
 *   - none yet: a soft card with a faint figure and the tinted action (never
 *     the solid accent; no price — owner: "you don't need to tell them the
 *     price"); tapping the card is the action;
 *   - waiting: that card animates, "Dressing you in …", live seconds;
 *   - done: the picture fills it (capped at 60svh), "Filled in" under it and a
 *     quiet Regenerate; a tap opens it full screen, Regenerate there too.
 *
 * The garments stay the hero by coming first. Keyed server-side by the SET
 * of garments, so the picture made on a stylist look is the one the saved
 * outfit shows.
 *
 * Client-safe: talks to `/api/try-on/preview` and `/api/try-on/photo` only.
 */

/** FAMILIAR's soft accent pill — an action, not a caption, and not THE button. */
const TINT_CHIP =
  "inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-3 text-[13px] font-semibold text-accent";

/** The "On you" card: the width of the clothes, about 3:4, capped. */
const CARD =
  "relative flex aspect-[3/4] max-h-[360px] w-full items-center justify-center overflow-hidden rounded-2xl border border-edge bg-sunk";

type Envelope<T> = { ok: true; data: T } | { ok: false; error: string };

export default function LookPreview({
  itemIds,
  lookName,
  initial,
  disabled = false,
}: {
  itemIds: string[];
  /** For "Dressing you in <name>…" and the full-screen title. */
  lookName: string;
  /** Server-rendered state; omitted, it is fetched (the stylist's looks have no page of their own). */
  initial?: LookPreviewState;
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
  /** "Same photo as last time" — Regenerate on a picture made from the photo still kept. */
  const [confirm, setConfirm] = useState(false);
  const tileRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  // A failure is seen where the person is looking: under a 60svh picture the
  // sentence would otherwise land below the fold.
  useEffect(() => {
    if (error && !sheet && !confirm) errorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error, sheet, confirm]);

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

  /**
   * Regenerate. From the photo still kept, the same inputs make much the same
   * picture, so say so first and offer the thing that would change it — a new
   * photo (owner, preview-01). From a photo since changed it goes straight
   * through: that is a different picture.
   */
  function requestRegenerate() {
    if (busy || disabled) return;
    if (state?.preview?.fromCurrentPhoto) {
      setError(null);
      setConfirm(true);
      return;
    }
    void generate(true);
  }

  /** Kept the moment it is chosen, then straight on into the picture. */
  async function onFile(file: File | undefined, regenerate = false) {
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
      setConfirm(false);
      // A kept picture is returned as-is without `regenerate`; after a NEW
      // photo from the confirm, the point is a picture from that photo.
      void generate(regenerate);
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
    <section data-testid="look-preview">
      {/*
        CLOTHES FIRST, THEN "ON YOU" (preview-01 v2). Dominik: "a bit weird to
        have a small box then a big box. Maybe clothes first then the area to
        see it on yourself?" So this section sits directly under the pieces,
        the same width, and every state lives in the same card: the offer,
        the wait, the picture.
      */}
      <p className="label">On you</p>

      {busy ? (
        <div ref={tileRef} className={CARD} data-testid="look-preview-waiting">
          <Silhouette className="motion-safe:animate-pulse" />
          <div className="thinking-sweep pointer-events-none absolute inset-0" aria-hidden />
          <div className="relative flex flex-col items-center gap-1 px-6 text-center">
            <span className="relative mb-1 flex size-2.5" aria-hidden>
              <span className="absolute inline-flex size-full rounded-full bg-accent opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex size-2.5 rounded-full bg-accent" />
            </span>
            <p className="text-[15px] font-medium leading-snug" role="status" aria-live="polite">
              Dressing you in {lookName}…
            </p>
            <p className="text-[12px] tabular-nums text-muted" data-testid="look-preview-seconds">
              {elapsed}s · usually about 6s
            </p>
          </div>
        </div>
      ) : preview ? (
        <div ref={tileRef}>
          <button
            type="button"
            onClick={() => setBig(true)}
            className="block w-full overflow-hidden rounded-2xl border border-edge bg-sunk active:opacity-80"
            aria-label={`See yourself in ${lookName}, full screen`}
            data-testid="look-preview-tile"
          >
            {/* `full` (1400 wide) for a box the width of the screen. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored rendition, sized for this box */}
            <img
              src={preview.url}
              alt={`You in ${lookName}`}
              className="mx-auto max-h-[60svh] w-full object-contain"
              data-testid="look-preview-image"
            />
          </button>
          {preview.filled.length > 0 && (
            <p className="mt-2 text-[12px] leading-snug text-muted" data-testid="look-preview-filled">
              Filled in: {preview.filled.join(", ")}
            </p>
          )}
          {state && (
            <button
              type="button"
              className="flex min-h-11 items-center gap-1 text-[13px] font-medium text-accent active:opacity-70 disabled:opacity-50"
              onClick={requestRegenerate}
              disabled={disabled}
              data-testid="look-preview-regenerate-inline"
            >
              <span aria-hidden>↻</span> Regenerate
            </button>
          )}
        </div>
      ) : state ? (
        <button
          type="button"
          className={`${CARD} w-full active:opacity-80 disabled:opacity-50`}
          onClick={start}
          disabled={disabled}
          data-testid="look-preview-go"
        >
          <Silhouette />
          <span className="relative flex flex-col items-center gap-2 px-6">
            <span className={TINT_CHIP} data-testid="look-preview-go-label">
              <PersonIcon /> Preview how I look
            </span>
            <span className="text-[13px] text-muted">See these clothes on you</span>
          </span>
        </button>
      ) : null}

      {error && (
        <p
          ref={errorRef}
          role="alert"
          className="mt-2 scroll-mb-24 rounded-xl border border-edge bg-sunk px-3 py-2 text-[13px] leading-snug"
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

      <Sheet
        open={confirm}
        label="Same photo as last time"
        onClose={() => setConfirm(false)}
        head={<p className="text-[17px] font-semibold">Same photo as last time</p>}
      >
        <div className="space-y-2 pb-2" data-testid="look-preview-confirm">
          <p className="pb-1 text-[14px] leading-relaxed">
            Your photo hasn&rsquo;t changed, so the new picture may look much the same.
          </p>
          {/* The picker itself, under the tap: no `capture`, so iOS offers the library too. */}
          <label
            className={`btn-block cursor-pointer ${saving ? "pointer-events-none opacity-60" : ""}`}
            data-testid="look-preview-confirm-new-photo"
          >
            {saving ? "Saving…" : "New photo"}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              data-testid="look-preview-confirm-photo"
              disabled={saving}
              onChange={(e) => {
                void onFile(e.target.files?.[0], true);
                e.target.value = "";
              }}
            />
          </label>
          <button
            type="button"
            className="btn-ghost w-full"
            data-testid="look-preview-confirm-anyway"
            disabled={saving}
            onClick={() => {
              setConfirm(false);
              void generate(true);
            }}
          >
            Try again anyway
          </button>
          <button
            type="button"
            className="tap w-full text-[14px] text-muted active:opacity-70"
            data-testid="look-preview-confirm-cancel"
            onClick={() => setConfirm(false)}
          >
            Cancel
          </button>
          {error && (
            <p role="alert" className="text-[13px]" data-testid="look-preview-confirm-error">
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
                  requestRegenerate();
                }}
              >
                <span className={TINT_CHIP}>
                  <span aria-hidden>↻</span> Regenerate
                </span>
              </button>
              <Link href="/try-on" className="tap flex items-center px-1 text-[13px] text-muted underline-offset-2 active:opacity-70">
                Change photo
              </Link>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** A faint figure, so the empty card says what will appear in it. */
function Silhouette({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 32"
      className={`pointer-events-none absolute inset-0 m-auto h-3/4 text-edge opacity-70 ${className}`}
      fill="currentColor"
      aria-hidden
    >
      <circle cx="12" cy="5" r="3.2" />
      <path d="M7.5 10h9l1.5 10h-3l-.5 11h-2.2l-.3-8-.3 8H9.5L9 20H6z" />
    </svg>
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
