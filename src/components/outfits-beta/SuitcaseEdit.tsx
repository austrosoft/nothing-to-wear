"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Sheet from "@/components/Sheet";
import NameLayer from "./NameLayer";

/**
 * A suitcase's header action: rename it, or delete it.
 *
 * Deleting a suitcase never deletes a look — the confirm says so in as many
 * words, because "delete" next to a set of outfits reads as deleting them.
 * The sheet and the name layer are portaled: PageHeader's backdrop-blur would
 * otherwise trap them inside the 52px row.
 */
export default function SuitcaseEdit({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/suitcases/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setError("That did not delete. Try again.");
      setBusy(false);
      return;
    }
    router.replace("/outfits/beta?tab=suitcases");
    router.refresh();
  }

  const close = () => {
    setSheet(false);
    setConfirming(false);
    setError(null);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setSheet(true)}
        className="tap flex shrink-0 items-center px-1 text-[15px] font-medium text-accent active:opacity-60"
        data-testid="suitcase-edit"
      >
        Edit
      </button>

      {sheet &&
        createPortal(
          <>
            <Sheet
              open={sheet}
              label="Edit suitcase"
              onClose={close}
              head={
                <div className="flex items-center justify-between">
                  <h2 className="min-w-0 truncate text-[17px] font-semibold">{name}</h2>
                  <button type="button" onClick={close} className="tap -mr-2 px-2 text-[15px] text-muted active:opacity-60">
                    Done
                  </button>
                </div>
              }
            >
              <div className="flex flex-col gap-2 pt-1" data-testid="suitcase-edit-sheet">
                <button
                  type="button"
                  onClick={() => {
                    setSheet(false);
                    setRenaming(true);
                  }}
                  className="btn-ghost w-full"
                  data-testid="suitcase-rename"
                >
                  Rename
                </button>
                {confirming ? (
                  <div className="card mt-2 p-3.5">
                    <p className="text-[14px] font-medium">Delete “{name}”?</p>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">
                      Only the suitcase and its pack ticks go. Every look in it stays in your outfits.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button type="button" onClick={() => setConfirming(false)} className="btn-ghost flex-1">
                        Keep it
                      </button>
                      <button type="button" onClick={remove} disabled={busy} className="btn-danger flex-1" data-testid="suitcase-delete-confirm">
                        {busy ? "Deleting…" : "Delete"}
                      </button>
                    </div>
                    {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirming(true)}
                    className="btn-base w-full text-danger active:bg-sunk"
                    data-testid="suitcase-delete"
                  >
                    Delete suitcase
                  </button>
                )}
              </div>
            </Sheet>
          </>,
          document.body,
        )}

      <NameLayer
        open={renaming}
        title="Rename suitcase"
        initial={name}
        commitLabel="Save"
        onClose={() => setRenaming(false)}
        onCommit={async (next) => {
          const res = await fetch(`/api/suitcases/${id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: next }),
          });
          const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
          // Pops the layer's history entry, which closes it.
          window.history.back();
          router.refresh();
        }}
      />
    </>
  );
}
