"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import NameLayer, { createSuitcaseRequest } from "./NameLayer";

/**
 * Making a suitcase, from wherever the screen offers it. Three shapes of one
 * control, because "creating a suitcase is not apparent" was the complaint:
 * the Suitcases tab's header action, the first card in its grid, and the
 * empty state's solid button. All three open the same name screen and land
 * in the new, empty suitcase, where "Add looks" is the next tap.
 */
export default function NewSuitcase({ kind }: { kind: "header" | "card" | "empty" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const trigger =
    kind === "header" ? (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="tap flex shrink-0 items-center gap-1 px-1 text-[15px] font-medium text-accent active:opacity-60"
        data-testid="new-suitcase-header"
      >
        <PlusIcon className="size-4" />
        New suitcase
      </button>
    ) : kind === "card" ? (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-full min-h-[200px] w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-[1.5px] border-dashed border-accent/40 text-accent active:bg-sunk"
        data-testid="new-suitcase-card"
      >
        <PlusIcon className="size-6" />
        <span className="text-[14px] font-medium">New suitcase</span>
      </button>
    ) : (
      <button type="button" onClick={() => setOpen(true)} className="btn-block" data-testid="new-suitcase-empty">
        Create your first suitcase
      </button>
    );

  return (
    <>
      {trigger}
      <NameLayer
        open={open}
        title="New suitcase"
        commitLabel="Create"
        onClose={() => setOpen(false)}
        onCommit={async (name) => {
          const made = await createSuitcaseRequest(name);
          // Replaces the layer's own history entry, so Back from the new
          // suitcase returns to the list rather than to a closed layer.
          router.replace(`/outfits/suitcases/${made.id}`);
        }}
      />
    </>
  );
}

export function PlusIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
