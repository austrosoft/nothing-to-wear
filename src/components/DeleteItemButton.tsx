"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";

/**
 * Lives in the header, deliberately at the opposite end of the screen from the
 * save button. Deleting a garment is rare and irreversible; saving is neither.
 */
export default function DeleteItemButton({
  id,
  name,
  returnTo = "/closet",
}: {
  id: string;
  name: string;
  /** The closet as she left it — search and filters kept. */
  returnTo?: string;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/items/${id}`, { method: "DELETE" });
      const payload = await response.json();
      if (!payload.ok) throw new Error(payload.error);
      router.push(returnTo);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this piece.");
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={`Delete ${name}`}
        onClick={() => setAsking(true)}
        className="tap -mr-2 flex items-center justify-center text-muted active:text-danger"
      >
        <svg viewBox="0 0 24 24" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 7h16M10 7V5.5A1.5 1.5 0 0 1 11.5 4h1A1.5 1.5 0 0 1 14 5.5V7" />
          <path d="M6.5 7 7.4 19a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7" />
        </svg>
      </button>

      {/* Portalled to the body: the header sets backdrop-filter, which makes it
          the containing block for fixed children, and a sheet rendered in place
          would be trapped inside the 52px header. `asking` is only ever true
          after a tap, so `document` always exists by then. */}
      {asking &&
        createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete this piece?"
          className="scrim z-50 flex items-end"
          /* Bottom-anchored, so it has to clear the keyboard like every other
             bottom-anchored thing in the app. This one is hand-rolled rather
             than a <Sheet>, which is exactly why it was missed. */
          style={{ paddingBottom: "var(--kb, 0px)" }}
          onClick={() => !busy && setAsking(false)}
        >
          {/* A sheet from the bottom: the confirm buttons land under the thumb. */}
          <div
            className="w-full rounded-t-3xl border-t border-edge bg-surface p-4"
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1rem)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-1 text-[15px] font-semibold">Delete “{name}”?</p>
            <p className="mt-1 px-1 text-[13px] text-muted">
              It leaves your closet and any outfits it is in. This cannot be undone.
            </p>
            {error && <p className="mt-2 px-1 text-[13px] text-danger">{error}</p>}
            <div className="mt-4 space-y-2">
              <button
                className="btn-base w-full bg-danger text-white"
                disabled={busy}
                onClick={remove}
              >
                {busy ? "Deleting…" : "Delete"}
              </button>
              <button className="btn-ghost w-full" disabled={busy} onClick={() => setAsking(false)}>
                Keep it
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
