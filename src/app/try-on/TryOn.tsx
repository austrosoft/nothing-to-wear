"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Thinking, { type ThinkingStage } from "@/components/Thinking";
import { imageUrl } from "@/lib/images/url";
import { formatCost, type TryOnResult } from "@/lib/ai/tryon-shared";

/**
 * The try-on test screen (tryon-01). TEMPORARY EXPERIMENT — see page.tsx.
 *
 * The person's photo is KEPT per account (tryon-02): "I don't want to have to
 * continually upload a picture of myself every time. I just pick one." It is
 * downscaled in the browser and saved the moment it is chosen, so the page
 * opens with it next time; Remove forgets it. Results are still a
 * session-only list for comparing and are never written anywhere.
 */
export interface TryOnLook {
  id: string;
  name: string;
  pieces: { itemId: string; name: string; imageId: string | null }[];
}

const STAGES: ThinkingStage[] = [
  { at: 0, text: "Sending your photo and the look…" },
  { at: 4, text: "Dressing you…" },
  { at: 12, text: "Getting the colours and the fit right…" },
  { at: 30, text: "Still going. Image models can be slow." },
];

/** What a phone photo becomes before it leaves the phone. The server takes it to 1024. */
const UPLOAD_PX = 1600;

async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, UPLOAD_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
    return blob ?? file;
  } catch {
    // A format the browser cannot decode goes as it is; the server says so if it cannot either.
    return file;
  }
}

type PhotoState = "idle" | "saving" | "removing";

export function TryOn({
  looks,
  savedPhotoId,
  estimate,
  model,
  configured,
}: {
  looks: TryOnLook[];
  /** This account's kept photo, or null. Served by /api/images, which checks ownership. */
  savedPhotoId: string | null;
  /** "~4¢", from PRICES on the server. */
  estimate: string;
  model: string;
  configured: boolean;
}) {
  const [photoId, setPhotoId] = useState<string | null>(savedPhotoId);
  const [photoState, setPhotoState] = useState<PhotoState>("idle");
  const [lookId, setLookId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState<TryOnResult[]>([]);
  const [shown, setShown] = useState(0);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const look = looks.find((l) => l.id === lookId) ?? null;
  const result = tries[shown] ?? null;

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [error]);

  /** Saved the moment it is chosen: that is what makes it there next time. */
  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setPhotoState("saving");
    try {
      const blob = await shrink(file);
      const form = new FormData();
      form.set("photo", blob, "photo.jpg");
      const res = await fetch("/api/try-on/photo", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as
        | { ok: true; data: { id: string } }
        | { ok: false; error: string }
        | null;
      if (!body) throw new Error(`The server answered ${res.status} with nothing readable.`);
      if (!body.ok) throw new Error(body.error);
      setPhotoId(body.data.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPhotoState("idle");
    }
  }

  async function removePhoto() {
    setError(null);
    setPhotoState("removing");
    try {
      const res = await fetch("/api/try-on/photo", { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as { ok: boolean; error?: string } | null;
      if (!body?.ok) throw new Error(body?.error ?? `The server answered ${res.status}.`);
      setPhotoId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPhotoState("idle");
    }
  }

  async function generate() {
    if (!photoId || !look) return;
    setError(null);
    setBusy(look.name);
    window.scrollTo({ top: 0 });
    try {
      // No photo in the request: the server dresses the one it kept.
      const form = new FormData();
      form.set("outfitId", look.id);
      const res = await fetch("/api/try-on", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as
        | { ok: true; data: TryOnResult }
        | { ok: false; error: string }
        | null;
      if (!body) throw new Error(`The server answered ${res.status} with nothing readable.`);
      if (!body.ok) throw new Error(body.error);
      setTries((prev) => [body.data, ...prev]);
      setShown(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  /* ------------------------------- waiting ------------------------------- */
  if (busy) {
    return (
      <div className="pt-3" data-testid="tryon-waiting">
        <p className="label mb-0">Dressing you in</p>
        <p className="mt-1 text-[17px] font-semibold leading-snug">{busy}…</p>
        <Thinking
          stages={STAGES}
          blurb={`One picture from ${model}. The result is not saved; your photo stays for next time.`}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 pt-3">
      {!configured && (
        <p className="card px-3.5 py-3 text-[13px] text-muted" data-testid="tryon-unconfigured">
          Gemini key not set on this server, so Generate will be refused. Everything else works.
        </p>
      )}

      {/* ------------------------------ result ------------------------------ */}
      {result && (
        <section data-testid="tryon-result">
          <div className="flex items-baseline justify-between gap-2">
            <p className="label mb-0 truncate">{result.outfitName}</p>
            <p className="shrink-0 text-[12px] tabular-nums text-muted" data-testid="tryon-meta">
              {result.seconds.toFixed(1)}s · {formatCost(result.dollars)}
            </p>
          </div>
          {/*
            Stacked on the phone, side by side where there is room. The result
            is capped at 60% of the screen so the "Filled in" tag under it is
            still above the fold — it is what explains a white tee he does not own.
          */}
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, never stored */}
              <img
                src={result.image}
                alt={`You in ${result.outfitName}`}
                className="max-h-[60svh] w-full rounded-2xl border border-edge bg-sunk object-contain"
              />
              {result.filled.length > 0 && (
                <p
                  className="mt-2 inline-flex rounded-full border border-edge bg-sunk px-3 py-1 text-[12px] text-muted"
                  data-testid="tryon-filled"
                >
                  Filled in: {result.filled.join(", ")}
                </p>
              )}
            </div>
            {photoId && (
              // eslint-disable-next-line @next/next/no-img-element -- the 500px thumb, about the size of this box at 3x
              <img
                src={imageUrl(photoId, "thumb")}
                alt="Your photo"
                className="mx-auto max-h-56 rounded-2xl border border-edge object-contain sm:max-h-none sm:w-full"
              />
            )}
          </div>
        </section>
      )}

      {/* ------------------------------- photo ------------------------------- */}
      <section>
        <p className="label">Your photo</p>
        <p className="text-[13px] leading-relaxed text-muted" data-testid="tryon-guidance">
          One photo, head to toe, facing the camera, arms slightly away from your body, plain wall,
          good light, fitted clothes.
        </p>
        <div className="mt-2.5 flex items-center gap-3">
          {photoId && (
            /*
             * `thumb` (500px wide), not `card`: card is derived from a cutout,
             * and asking for one starts a cutout of a PERSON — nothing wants
             * that. 96x128 is 288px wide at 3x, so 500 stays inside 2x.
             */
            // eslint-disable-next-line @next/next/no-img-element -- a stored rendition, sized for this box
            <img
              src={imageUrl(photoId, "thumb")}
              alt="Your photo"
              className="h-32 w-24 shrink-0 rounded-xl border border-edge bg-sunk object-cover"
              data-testid="tryon-preview"
            />
          )}
          <div className="flex flex-col items-start gap-1">
            {/* No `capture`: iOS then offers the library as well as the camera. */}
            <label
              className={`btn-ghost cursor-pointer ${photoState !== "idle" ? "pointer-events-none opacity-60" : ""}`}
            >
              {photoState === "saving" ? "Saving…" : photoId ? "Change photo" : "Add photo"}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                data-testid="tryon-photo"
                disabled={photoState !== "idle"}
                onChange={(e) => {
                  void onFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {photoId && (
              <button
                type="button"
                className="tap px-1 text-[13px] text-muted underline-offset-2 active:opacity-70 disabled:opacity-60"
                data-testid="tryon-remove-photo"
                disabled={photoState !== "idle"}
                onClick={() => void removePhoto()}
              >
                {photoState === "removing" ? "Removing…" : "Remove"}
              </button>
            )}
          </div>
        </div>
        {photoId && (
          <p className="mt-2 text-[12px] text-muted" data-testid="tryon-kept">
            Kept on your account for next time. Only you can see it.
          </p>
        )}
      </section>

      {/* ------------------------------- looks ------------------------------- */}
      <section>
        <p className="label">Look</p>
        {looks.length === 0 ? (
          <p className="text-[13px] text-muted">
            No saved looks yet.{" "}
            <Link href="/stylist" className="text-accent underline">
              Ask the stylist
            </Link>{" "}
            and save one first.
          </p>
        ) : (
          <ul className="space-y-2" role="radiogroup" aria-label="Look">
            {looks.map((l) => {
              const on = l.id === lookId;
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-testid={`tryon-look-${l.id}`}
                    onClick={() => setLookId(on ? null : l.id)}
                    className={`tap flex w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left transition-colors active:opacity-70 ${
                      on ? "border-accent bg-accent/10" : "border-edge bg-surface"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{l.name}</span>
                      <span className="block text-[12px] text-muted">
                        {l.pieces.length} {l.pieces.length === 1 ? "piece" : "pieces"}
                      </span>
                    </span>
                    <span className="flex shrink-0 -space-x-2">
                      {l.pieces.slice(0, 4).map((p) =>
                        p.imageId ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a chip rendition, sized for this box
                          <img
                            key={p.itemId}
                            src={imageUrl(p.imageId, "chip")}
                            alt=""
                            loading="lazy"
                            className="size-10 rounded-lg border border-edge bg-sunk object-contain"
                          />
                        ) : (
                          <span key={p.itemId} className="size-10 rounded-lg border border-edge bg-sunk" />
                        ),
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ------------------------------ commit ------------------------------ */}
      <div className="border-t border-edge pt-6">
        {error && (
          <p
            ref={errorRef}
            role="alert"
            className="mb-3 rounded-xl border border-edge bg-sunk px-3.5 py-2.5 text-[14px]"
            data-testid="tryon-error"
          >
            {error}
          </p>
        )}
        {photoId && look ? (
          <button
            type="button"
            className="btn-block min-h-[52px]"
            data-testid="tryon-generate"
            onClick={() => void generate()}
          >
            Generate · {estimate}
          </button>
        ) : (
          <p className="text-center text-[13px] text-muted" data-testid="tryon-next-step">
            {!photoId ? "Add your photo, then pick a look." : "Pick a look to try on."}
          </p>
        )}
      </div>

      {/* --------------------------- session list --------------------------- */}
      {tries.length > 1 && (
        <section data-testid="tryon-history">
          <p className="label">This session</p>
          <ul className="grid grid-cols-3 gap-2">
            {tries.map((t, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => {
                    setShown(i);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className={`tap block w-full overflow-hidden rounded-xl border text-left ${
                    i === shown ? "border-accent" : "border-edge"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a data URL */}
                  <img src={t.image} alt="" className="aspect-[3/4] w-full bg-sunk object-cover" />
                  <span className="block truncate px-1.5 pt-1 text-[11px] font-medium">{t.outfitName}</span>
                  <span className="block px-1.5 pb-1 text-[11px] tabular-nums text-muted">
                    {t.seconds.toFixed(1)}s · {formatCost(t.dollars)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
