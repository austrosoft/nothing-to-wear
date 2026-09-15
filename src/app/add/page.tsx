"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ItemForm, { EMPTY_ITEM, toApiPayload, type ItemFormValues } from "@/components/ItemForm";
import { PageHeader, Screen } from "@/components/PageHeader";
import StickyAction from "@/components/StickyAction";
import { imageUrl } from "@/lib/images/url";
import type { GarmentAnalysis } from "@/lib/ai/schemas";
import type { Category, Season } from "@/lib/taxonomy";

/**
 * Capture-first. Cataloguing a wardrobe means doing this forty times in a row,
 * so the screen is a queue: shoot a batch, and review one garment at a time
 * with a thumbnail strip showing what is still labelling, ready or saved.
 * Everything but name, category, colours and seasons is folded away — those
 * four are what Claude gets wrong; the rest it gets right or leaves blank.
 */

type Phase = "uploading" | "labelling" | "ready" | "saving" | "saved" | "failed";

interface Draft {
  key: string;
  /** Local object URL, shown until the stored rendition exists. */
  preview: string;
  imageId?: string;
  hasCutout?: boolean;
  phase: Phase;
  values: ItemFormValues;
  /** Labelling or saving went wrong; the photo is still fine to fill in by hand. */
  error?: string;
  confidence?: number;
  savedId?: string;
}

export default function AddPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useRef<string[]>([]);

  // Object URLs outlive the component unless we hand them back.
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const patch = (key: string, changes: Partial<Draft>) =>
    setDrafts((current) => current.map((d) => (d.key === key ? { ...d, ...changes } : d)));

  async function handleFiles(list: FileList | null) {
    if (!list?.length) return;
    setUploadError(null);

    const staged = Array.from(list).map((file, i) => {
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      return {
        file,
        draft: {
          key: `${Date.now()}-${i}`,
          preview,
          phase: "uploading" as Phase,
          values: EMPTY_ITEM,
        } satisfies Draft,
      };
    });

    setDrafts((current) => [...current, ...staged.map((s) => s.draft)]);
    setSelected((current) => current ?? staged[0].draft.key);
    if (fileInput.current) fileInput.current.value = "";

    // Two passes. Uploading is local and quick, so every photo gets a real
    // thumbnail fast; labelling is a vision call each, so it queues behind them
    // rather than firing a camera roll at the API at once.
    const uploaded: { key: string; imageId: string }[] = [];
    for (const { file, draft } of staged) {
      try {
        const form = new FormData();
        form.append("files", file);
        const [image] = await postJson<{ id: string; hasCutout: boolean }[]>("/api/images", form);
        patch(draft.key, { imageId: image.id, hasCutout: image.hasCutout, phase: "labelling" });
        uploaded.push({ key: draft.key, imageId: image.id });
      } catch (err) {
        patch(draft.key, { phase: "failed", error: message(err) });
        setUploadError(message(err));
      }
    }

    for (const { key, imageId } of uploaded) {
      try {
        const analysis = await postJson<GarmentAnalysis>("/api/analyze", { imageIds: [imageId] });
        patch(key, {
          phase: "ready",
          values: toFormValues(analysis),
          confidence: analysis.confidence,
          error: undefined,
        });
      } catch (err) {
        // A missing API key (503) or a refused photo is not a dead end: the
        // photo is stored, so hand the user an empty form instead of a wall.
        patch(key, { phase: "ready", error: message(err) });
      }
    }
  }

  async function save(draft: Draft): Promise<boolean> {
    if (!draft.imageId || !draft.values.name.trim()) return false;
    patch(draft.key, { phase: "saving", error: undefined });
    try {
      const item = await postJson<{ id: string }>("/api/items", {
        ...toApiPayload(draft.values),
        imageIds: [draft.imageId],
        aiGenerated: 0,
      });
      patch(draft.key, { phase: "saved", savedId: item.id });
      return true;
    } catch (err) {
      patch(draft.key, { phase: "ready", error: message(err) });
      return false;
    }
  }

  /** Save, then move to the next garment still waiting — the whole loop, one tap. */
  async function saveAndAdvance(draft: Draft) {
    const done = await save(draft);
    if (!done) return;
    const rest = drafts.filter((d) => d.key !== draft.key && d.phase !== "saved");
    const after = rest.find((d) => drafts.indexOf(d) > drafts.indexOf(draft)) ?? rest[0];
    if (after) setSelected(after.key);
  }

  async function saveAll() {
    setSavingAll(true);
    for (const draft of drafts) {
      if (draft.phase === "ready" && draft.values.name.trim()) await save(draft);
    }
    setSavingAll(false);
  }

  const current = drafts.find((d) => d.key === selected) ?? null;
  const ready = drafts.filter((d) => d.phase === "ready" && d.values.name.trim()).length;
  const saved = drafts.filter((d) => d.phase === "saved").length;
  const working = drafts.some((d) => d.phase === "uploading" || d.phase === "labelling");

  const subtitle = drafts.length
    ? [ready ? `${ready} to review` : null, saved ? `${saved} saved` : null, working ? "working…" : null]
        .filter(Boolean)
        .join(" · ") || "One garment per photo"
    : "One garment per photo";

  return (
    <>
      <PageHeader
        title="Add"
        subtitle={subtitle}
        action={
          ready > 1 ? (
            <button
              className="tap -mr-2 px-2 text-[15px] font-semibold text-accent disabled:opacity-40"
              disabled={savingAll}
              onClick={saveAll}
            >
              {savingAll ? "Saving…" : `Save all ${ready}`}
            </button>
          ) : saved > 0 ? (
            <Link href="/closet" className="tap -mr-2 flex items-center px-2 text-[15px] font-semibold text-accent">
              Closet
            </Link>
          ) : undefined
        }
      />

      <Screen>
        <Capture
          ref={fileInput}
          compact={drafts.length > 0}
          onFiles={handleFiles}
        />

        {uploadError && (
          <p className="card mt-3 border-danger/50 px-3.5 py-2.5 text-[13px] text-danger">
            {uploadError}
          </p>
        )}

        {drafts.length > 0 && (
          <div className="scroll-row mt-3 py-0.5">
            {drafts.map((draft) => (
              <Thumb
                key={draft.key}
                draft={draft}
                on={draft.key === selected}
                onSelect={() => setSelected(draft.key)}
              />
            ))}
          </div>
        )}

        {current && (
          <Review
            key={current.key}
            draft={current}
            onChange={(values) => patch(current.key, { values })}
            onSave={() => saveAndAdvance(current)}
          />
        )}
      </Screen>
    </>
  );
}

/**
 * The dominant control until there is something to review. `capture` opens the
 * camera straight onto the garment rather than the photo library.
 */
function Capture({
  ref,
  compact,
  onFiles,
}: {
  ref: React.RefObject<HTMLInputElement | null>;
  compact: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  const input = (
    <input
      ref={ref}
      id="capture"
      type="file"
      accept="image/*"
      capture="environment"
      multiple
      className="sr-only"
      onChange={(e) => onFiles(e.target.files)}
    />
  );

  if (compact) {
    return (
      <label htmlFor="capture" className="btn-ghost w-full cursor-pointer">
        <CameraGlyph className="size-5" />
        Take more photos
        {input}
      </label>
    );
  }

  return (
    <label
      htmlFor="capture"
      className="card flex min-h-[calc(100dvh-var(--header-h)-var(--tabs-h)-env(safe-area-inset-top)-env(safe-area-inset-bottom)-2.5rem)]
                 cursor-pointer flex-col items-center justify-center gap-3 border-dashed px-6 py-10
                 text-center active:bg-sunk"
    >
      <span className="flex size-20 items-center justify-center rounded-full bg-accent text-accent-ink">
        <CameraGlyph className="size-9" />
      </span>
      <span className="text-[17px] font-semibold">Photograph a garment</span>
      <span className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
        One piece per shot, laid flat on a plain surface. Shoot a whole batch —
        Clother cuts each one out and labels it while you keep going.
      </span>
      <span className="btn-primary mt-1 px-6">Open camera</span>
      {input}
    </label>
  );
}

function Thumb({
  draft,
  on,
  onSelect,
}: {
  draft: Draft;
  on: boolean;
  onSelect: () => void;
}) {
  const busy = draft.phase === "uploading" || draft.phase === "labelling";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={on ? "true" : undefined}
      aria-label={`${draft.values.name || "Untitled photo"} — ${STATE_LABEL[draft.phase]}`}
      className={`cutout-bg relative size-16 overflow-hidden rounded-xl border-2 ${
        on ? "border-accent" : "border-edge"
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src(draft, "thumb")} alt="" className="size-full object-contain p-0.5" />
      {busy && (
        <span className="absolute inset-0 flex items-center justify-center bg-canvas/70">
          <Spinner />
        </span>
      )}
      {draft.phase === "saved" && (
        <span className="absolute inset-0 flex items-center justify-center bg-accent/85 text-accent-ink">
          <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        </span>
      )}
      {draft.phase === "failed" && (
        <span className="absolute inset-0 flex items-center justify-center bg-danger/85 text-[20px] font-bold text-white">
          !
        </span>
      )}
      {draft.phase === "ready" && draft.confidence !== undefined && draft.confidence < 0.5 && (
        <span className="absolute right-1 top-1 size-2.5 rounded-full bg-danger ring-2 ring-canvas" />
      )}
    </button>
  );
}

const STATE_LABEL: Record<Phase, string> = {
  uploading: "uploading",
  labelling: "labelling",
  ready: "ready to check",
  saving: "saving",
  saved: "saved",
  failed: "failed",
};

function Review({
  draft,
  onChange,
  onSave,
}: {
  draft: Draft;
  onChange: (values: ItemFormValues) => void;
  onSave: () => void;
}) {
  const lowConfidence = draft.confidence !== undefined && draft.confidence < 0.5;

  return (
    <div className="mt-3">
      <div className="card cutout-bg relative h-[220px] overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src(draft, "full")} alt="" className="size-full object-contain p-2" />
        <span className="absolute left-2 top-2 rounded-full bg-canvas/85 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted backdrop-blur">
          {STATE_LABEL[draft.phase]}
        </span>
      </div>

      {draft.phase === "uploading" || draft.phase === "labelling" ? (
        <p className="mt-4 flex items-center justify-center gap-2 py-6 text-[14px] text-muted">
          <Spinner />
          {draft.phase === "uploading" ? "Storing the photo…" : "Claude is reading the photo…"}
        </p>
      ) : draft.phase === "saved" ? (
        <div className="card mt-3 flex items-center gap-3 p-3.5">
          <p className="flex-1 text-[14px] font-medium">Saved to your closet.</p>
          <Link href={`/closet/${draft.savedId}`} className="btn-ghost px-4">
            View
          </Link>
        </div>
      ) : draft.phase === "failed" ? (
        <p className="card mt-3 border-danger/50 px-3.5 py-3 text-[13px] text-danger">
          {draft.error ?? "This photo could not be stored."}
        </p>
      ) : (
        <>
          {draft.error && (
            <Notice tone="danger">
              {draft.error} <span className="opacity-80">Fill it in yourself and save.</span>
            </Notice>
          )}
          {!draft.error && lowConfidence && (
            <Notice tone="warn">
              Hard to read — check the name and colours before saving.
            </Notice>
          )}

          <div className="mt-3">
            <ItemForm mode="quick" value={draft.values} onChange={onChange}>
              <StickyAction>
                <button
                  className="btn-block shadow-lg"
                  disabled={draft.phase === "saving" || !draft.values.name.trim()}
                  onClick={onSave}
                >
                  {draft.phase === "saving" ? "Saving…" : "Save to closet"}
                </button>
              </StickyAction>
            </ItemForm>
          </div>
        </>
      )}
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "danger"; children: React.ReactNode }) {
  return (
    <p
      className={`mt-3 rounded-xl px-3.5 py-2.5 text-[13px] leading-snug ${
        tone === "danger" ? "bg-danger/10 text-danger" : "bg-sunk text-ink"
      }`}
    >
      {children}
    </p>
  );
}

function Spinner() {
  return (
    <svg viewBox="0 0 24 24" className="size-5 animate-spin text-accent" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

function CameraGlyph({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2L8 5h8l1.5 2h2A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" />
      <circle cx="12" cy="13" r="3.4" />
    </svg>
  );
}

/** The stored rendition once there is one, the local file until then. */
function src(draft: Draft, variant: "thumb" | "full") {
  if (!draft.imageId) return draft.preview;
  return imageUrl(draft.imageId, draft.hasCutout ? "cutout" : variant);
}

/** Unwraps the `{ ok, data }` envelope every API route returns. */
async function postJson<T>(url: string, body: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const response = await fetch(url, {
    method: "POST",
    headers: isForm ? undefined : { "Content-Type": "application/json" },
    body: isForm ? body : JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload.data as T;
}

function message(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}

function toFormValues(a: GarmentAnalysis): ItemFormValues {
  return {
    name: a.name,
    category: a.category as Category,
    subcategory: a.subcategory ?? "",
    brand: a.brand ?? "",
    colors: a.colors,
    pattern: a.pattern,
    material: a.material ?? "",
    formality: a.formality,
    warmth: a.warmth,
    seasons: a.seasons as Season[],
    fit: a.fit ?? "",
    size: a.size ?? "",
    status: "owned",
    notes: "",
    styleDescription: a.styleDescription,
  };
}
