"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import ItemForm, { EMPTY_ITEM, toApiPayload, type ItemFormValues } from "@/components/ItemForm";
import type { GarmentAnalysis } from "@/lib/ai/schemas";
import type { Category, Season } from "@/lib/taxonomy";

type Phase = "labelling" | "ready" | "saving" | "saved" | "error";

interface Draft {
  imageId: string;
  hasCutout: boolean;
  phase: Phase;
  values: ItemFormValues;
  error?: string;
  confidence?: number;
  savedId?: string;
}

export default function AddPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const patch = (imageId: string, changes: Partial<Draft>) =>
    setDrafts((current) =>
      current.map((d) => (d.imageId === imageId ? { ...d, ...changes } : d)),
    );

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploadError(null);
    setUploading(true);

    try {
      const form = new FormData();
      for (const file of files) form.append("files", file);

      const uploaded = await postJson<{ id: string; hasCutout: boolean }[]>(
        "/api/images",
        form,
      );

      setDrafts((current) => [
        ...uploaded.map((u) => ({
          imageId: u.id,
          hasCutout: u.hasCutout,
          phase: "labelling" as Phase,
          values: EMPTY_ITEM,
        })),
        ...current,
      ]);

      // Label one at a time: each call is a vision request, and firing a whole
      // camera roll at once would just collect rate-limit errors.
      for (const upload of uploaded) {
        try {
          const analysis = await postJson<GarmentAnalysis>("/api/analyze", {
            imageIds: [upload.id],
          });
          patch(upload.id, {
            phase: "ready",
            values: toFormValues(analysis),
            confidence: analysis.confidence,
          });
        } catch (err) {
          patch(upload.id, { phase: "error", error: message(err) });
        }
      }
    } catch (err) {
      setUploadError(message(err));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function save(draft: Draft) {
    patch(draft.imageId, { phase: "saving" });
    try {
      const item = await postJson<{ id: string }>("/api/items", {
        ...toApiPayload(draft.values),
        imageIds: [draft.imageId],
        aiGenerated: 0,
      });
      patch(draft.imageId, { phase: "saved", savedId: item.id });
    } catch (err) {
      patch(draft.imageId, { phase: "error", error: message(err) });
    }
  }

  const pending = drafts.filter((d) => d.phase === "ready").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Add pieces</h1>
        <Link href="/closet" className="ml-auto text-sm text-muted hover:text-ink">
          Back to closet
        </Link>
      </div>

      <label
        className="card flex cursor-pointer flex-col items-center gap-2 border-dashed px-6 py-10 text-center hover:bg-sunk"
        htmlFor="photos"
      >
        <span className="text-base font-medium">
          {uploading ? "Uploading…" : "Take or choose photos"}
        </span>
        <span className="max-w-sm text-sm text-muted">
          One garment per photo works best. Lay it flat on a plain surface and
          Clother will cut it out and label it.
        </span>
        <input
          ref={fileInput}
          id="photos"
          type="file"
          accept="image/*"
          multiple
          capture="environment"
          className="sr-only"
          disabled={uploading}
          onChange={(e) => handleFiles(e.target.files)}
        />
      </label>

      {uploadError && (
        <p className="card border-danger px-4 py-3 text-sm text-danger">{uploadError}</p>
      )}

      {pending > 1 && (
        <p className="text-sm text-muted">
          {pending} pieces labelled and waiting for you to confirm.
        </p>
      )}

      <div className="space-y-4">
        {drafts.map((draft) => (
          <DraftCard key={draft.imageId} draft={draft} onChange={patch} onSave={save} />
        ))}
      </div>
    </div>
  );
}

function DraftCard({
  draft,
  onChange,
  onSave,
}: {
  draft: Draft;
  onChange: (imageId: string, changes: Partial<Draft>) => void;
  onSave: (draft: Draft) => void;
}) {
  const lowConfidence = draft.confidence !== undefined && draft.confidence < 0.5;

  return (
    <div className="card overflow-hidden md:flex">
      <div className="cutout-bg md:w-64 md:shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/images/${draft.imageId}?v=${draft.hasCutout ? "cutout" : "full"}`}
          alt=""
          className="aspect-square w-full object-contain p-3"
        />
      </div>

      <div className="flex-1 p-4">
        {draft.phase === "labelling" && (
          <p className="py-8 text-center text-sm text-muted">Reading the photo…</p>
        )}

        {draft.phase === "saved" && (
          <div className="flex items-center gap-3 py-8">
            <p className="text-sm font-medium">Saved to your closet.</p>
            <Link href={`/closet/${draft.savedId}`} className="btn-ghost">
              View
            </Link>
          </div>
        )}

        {draft.phase === "error" && (
          <div className="space-y-2 py-6">
            <p className="text-sm text-danger">{draft.error}</p>
            <button
              className="btn-ghost"
              onClick={() =>
                onChange(draft.imageId, { phase: "ready", error: undefined })
              }
            >
              Fill it in myself
            </button>
          </div>
        )}

        {(draft.phase === "ready" || draft.phase === "saving") && (
          <>
            {lowConfidence && (
              <p className="mb-3 rounded-lg bg-sunk px-3 py-2 text-xs text-muted">
                This photo was hard to read — worth checking the details before saving.
              </p>
            )}
            <ItemForm
              value={draft.values}
              onChange={(values) => onChange(draft.imageId, { values })}
            >
              <div className="flex gap-2 pt-1">
                <button
                  className="btn-primary"
                  disabled={draft.phase === "saving" || !draft.values.name.trim()}
                  onClick={() => onSave(draft)}
                >
                  {draft.phase === "saving" ? "Saving…" : "Save to closet"}
                </button>
              </div>
            </ItemForm>
          </>
        )}
      </div>
    </div>
  );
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
