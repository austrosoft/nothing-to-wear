"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * A suitcase's name, typed on a screen of its own — the ShortText layer's
 * pattern (components/LongText.tsx): a full-screen layer, not a route, with
 * the field focused on open and the back gesture closing it.
 *
 * Two differences, both because THIS layer commits rather than filling a
 * form field:
 *
 * - It is CONTROLLED and PORTALED. The "New suitcase" header action lives in
 *   PageHeader, whose backdrop-blur traps `position: fixed` inside the 52px
 *   row; a portal to <body> is the header's own documented answer.
 * - Back CANCELS and "Create"/"Save" commits. ShortText's back accepts INTO a
 *   form that still has its own Save; here there is no form behind it, so a
 *   back that wrote would be a save nobody pressed. One labelled commit, the
 *   keyboard's return key being the same act.
 */
export default function NameLayer(props: {
  open: boolean;
  title: string;
  initial?: string;
  commitLabel: string;
  placeholder?: string;
  onCommit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  // Mounted fresh on every open, so the draft starts from `initial` without an
  // effect copying it in.
  if (!props.open || typeof document === "undefined") return null;
  return <Layer {...props} />;
}

function Layer({
  title,
  initial = "",
  commitLabel,
  placeholder = "e.g. Japan trip",
  onCommit,
  onClose,
}: {
  open: boolean;
  title: string;
  initial?: string;
  commitLabel: string;
  placeholder?: string;
  /** Resolves when written; a thrown error's message is shown under the field. */
  onCommit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    field.current?.focus();

    // The back gesture closes the layer instead of leaving the page.
    window.history.pushState({ nameLayer: true }, "");
    const onPop = () => closeRef.current();
    window.addEventListener("popstate", onPop);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  async function commit() {
    const name = draft.trim();
    if (!name) {
      setError("Give it a name first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCommit(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
      setBusy(false);
    }
  }

  return createPortal(
    <div data-text-editor className="fixed inset-0 z-[60] flex flex-col bg-canvas" data-testid="name-layer">
      <div
        className="flex shrink-0 items-center gap-2 border-b border-edge px-4"
        style={{ paddingTop: "env(safe-area-inset-top)", height: "calc(var(--header-h) + env(safe-area-inset-top))" }}
      >
        <button
          type="button"
          onClick={() => window.history.back()}
          className="tap -ml-2 flex items-center gap-1 px-2 text-[15px] font-medium text-muted"
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m15 18-6-6 6-6" />
          </svg>
          Back
        </button>
        <h2 className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold">{title}</h2>
        <button
          type="button"
          onClick={commit}
          disabled={busy || !draft.trim()}
          className="tap -mr-2 px-2 text-[15px] font-semibold text-accent disabled:opacity-40"
          data-testid="name-commit"
        >
          {busy ? "Saving…" : commitLabel}
        </button>
      </div>

      <div className="flex-1" style={{ marginBottom: "var(--kb, 0px)" }}>
        <input
          ref={field}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit();
            }
          }}
          maxLength={60}
          placeholder={placeholder}
          autoCapitalize="sentences"
          autoCorrect="off"
          enterKeyHint="done"
          className="w-full bg-canvas px-4 py-3 text-[16px] leading-relaxed outline-none"
          data-testid="name-input"
        />
        <p className="px-4 text-[13px] leading-snug text-muted">
          {error ? <span className="text-danger">{error}</span> : "A trip, a season, a week of work. A look can be in several."}
        </p>
      </div>
    </div>,
    document.body,
  );
}

/** POST /api/suitcases → the new suitcase's id. Throws the server's sentence. */
export async function createSuitcaseRequest(name: string): Promise<{ id: string; name: string }> {
  const res = await fetch("/api/suitcases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { id: string; name: string }; error?: string } | null;
  if (!res.ok || !body?.ok || !body.data) throw new Error(body?.error ?? "That did not save. Try again.");
  return body.data;
}
