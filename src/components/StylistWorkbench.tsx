"use client";

import { useState } from "react";
import Link from "next/link";
import OutfitBoard from "@/components/OutfitBoard";
import type { StylistOutfit, StylistResult } from "@/lib/ai/stylist";

/** Taps instead of typing — the app is used one-handed in front of a wardrobe. */
const EXAMPLES = [
  "I want to feel cute",
  "smart casual dinner",
  "cold and colourful",
  "formal but not stuffy",
  "working from home but presentable",
];

type SaveState = "idle" | "saving" | "saved" | "error";

interface SaveInfo {
  state: SaveState;
  outfitId?: string;
  error?: string;
}

export default function StylistWorkbench({ aiConfigured }: { aiConfigured: boolean }) {
  const [request, setRequest] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<StylistResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(!aiConfigured);
  const [saves, setSaves] = useState<Record<string, SaveInfo>>({});

  async function ask(vibe: string) {
    const trimmed = vibe.trim();
    if (!trimmed || loading) return;

    setRequest(trimmed);
    setLoading(true);
    setError(null);
    setResult(null);
    setSaves({});

    try {
      const data = await post<StylistResult>({ action: "suggest", request: trimmed });
      setResult(data);
      setNotConfigured(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) setNotConfigured(true);
      else setError(message(err));
    } finally {
      setLoading(false);
    }
  }

  async function save(outfit: StylistOutfit, key: string) {
    setSaves((current) => ({ ...current, [key]: { state: "saving" } }));
    try {
      const saved = await post<{ id: string }>({
        action: "save",
        name: outfit.name,
        occasion: result?.request,
        rationale: outfit.rationale,
        pieces: outfit.pieces.map((piece) => ({
          itemId: piece.itemId,
          slot: piece.slot,
          styleNote: piece.styleNote,
        })),
      });
      setSaves((current) => ({
        ...current,
        [key]: { state: "saved", outfitId: saved.id },
      }));
    } catch (err) {
      setSaves((current) => ({
        ...current,
        [key]: { state: "error", error: message(err) },
      }));
    }
  }

  return (
    <div className="space-y-5">
      <form
        className="card space-y-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(request);
        }}
      >
        <div>
          <label className="label" htmlFor="vibe">
            What are you dressing for?
          </label>
          <input
            id="vibe"
            name="vibe"
            className="field"
            autoComplete="off"
            placeholder="It's cold and I have a dinner…"
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            disabled={loading}
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="rounded-full border border-edge bg-surface px-3 py-1 text-sm text-muted transition-colors hover:bg-sunk hover:text-ink disabled:opacity-50"
              disabled={loading}
              onClick={() => void ask(example)}
            >
              {example}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <button className="btn-primary" type="submit" disabled={loading || !request.trim()}>
            {loading ? "Thinking…" : "Dress me"}
          </button>
          {loading && (
            <p className="text-sm text-muted">
              Reading your closet and putting looks together — this takes a moment.
            </p>
          )}
        </div>
      </form>

      {notConfigured && (
        <div className="card space-y-1 px-4 py-3">
          <p className="text-sm font-medium">The stylist needs an API key.</p>
          <p className="text-sm text-muted">
            Add <code className="rounded bg-sunk px-1">ANTHROPIC_API_KEY</code> to{" "}
            <code className="rounded bg-sunk px-1">.env.local</code> and restart the server. The
            rest of Clother works without one.
          </p>
        </div>
      )}

      {error && <p className="card border-danger px-4 py-3 text-sm text-danger">{error}</p>}

      {result && (
        <div className="space-y-4">
          {result.outfits.length > 0 && (
            <p className="text-sm text-muted">
              {result.outfits.length} {result.outfits.length === 1 ? "look" : "looks"} for “
              {result.request}”, chosen from {result.consideredCount} of your{" "}
              {result.closetSize} pieces.
            </p>
          )}

          {result.outfits.map((outfit, i) => {
            const key = `${i}-${outfit.name}`;
            return (
              <OutfitCard
                key={key}
                outfit={outfit}
                save={saves[key] ?? { state: "idle" }}
                onSave={() => void save(outfit, key)}
              />
            );
          })}

          {result.outfits.length === 0 && (
            <div className="card space-y-2 px-6 py-10 text-center">
              <p className="text-base font-medium">No complete outfit came out of that.</p>
              <p className="mx-auto max-w-sm text-sm text-muted">
                Try describing the occasion differently, or add the missing half of your closet —
                a look needs a top and a bottom, or a dress.
              </p>
            </div>
          )}

          {result.warnings.length > 0 && (
            <ul className="space-y-1 text-xs text-muted">
              {result.warnings.map((warning, i) => (
                <li key={i}>· {warning}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function OutfitCard({
  outfit,
  save,
  onSave,
}: {
  outfit: StylistOutfit;
  save: SaveInfo;
  onSave: () => void;
}) {
  return (
    <article className="card space-y-4 p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-medium tracking-tight">{outfit.name}</h2>
        {outfit.confidence < 0.5 && (
          <span className="rounded-full bg-sunk px-2 py-0.5 text-[11px] text-muted">
            A stretch for this closet
          </span>
        )}
      </div>

      <OutfitBoard items={outfit.pieces} />

      <p className="text-sm text-muted">{outfit.rationale}</p>

      <div className="flex flex-wrap items-center gap-3">
        {save.state === "saved" ? (
          <>
            <p className="text-sm font-medium">Saved to your outfits.</p>
            {/* The saved look is where the real outfit board lives — this card
                only ever shows the lightweight preview. */}
            <Link href={`/outfits/${save.outfitId}`} className="btn-ghost">
              View the look
            </Link>
          </>
        ) : (
          <button className="btn-ghost" onClick={onSave} disabled={save.state === "saving"}>
            {save.state === "saving" ? "Saving…" : "Save to my outfits"}
          </button>
        )}
        {save.state === "error" && <p className="text-sm text-danger">{save.error}</p>}
      </div>
    </article>
  );
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Unwraps the `{ ok, data }` envelope every API route returns. */
async function post<T>(body: unknown): Promise<T> {
  const response = await fetch("/api/style", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!payload?.ok) {
    throw new ApiError(payload?.error ?? `Request failed (${response.status})`, response.status);
  }
  return payload.data as T;
}

function message(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}
