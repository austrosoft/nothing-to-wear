"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Sheet from "@/components/Sheet";
import NameLayer, { createSuitcaseRequest } from "./NameLayer";
import { SuitcaseIcon } from "./LookCard";
import { PlusIcon } from "./NewSuitcase";

interface SuitcaseOption {
  id: string;
  name: string;
  lookCount: number;
}

/**
 * "Add to suitcase" on a look's own page: a row that says where the look is,
 * and a sheet of suitcase chips with "New suitcase" first.
 *
 * A look can be in as many suitcases as she likes, so the chips are a
 * multi-select. Nothing is written until Done — one PUT for the whole set —
 * so Cancel means cancel. Making a new suitcase from here does write the
 * suitcase (it has to exist to be ticked), and ticks it for this look.
 */
export default function AddToSuitcase({
  outfitId,
  suitcases: initial,
  current,
}: {
  outfitId: string;
  suitcases: SuitcaseOption[];
  current: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  // Suitcases made from this sheet, until the refreshed page carries them.
  const [created, setCreated] = useState<SuitcaseOption[]>([]);
  const options = [...created.filter((c) => !initial.some((i) => i.id === c.id)), ...initial];
  const [picked, setPicked] = useState<Set<string>>(new Set(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function start() {
    setPicked(new Set(current));
    setError(null);
    setBusy(false);
    setOpen(true);
  }

  async function done() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/outfits/${outfitId}/suitcases`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ suitcaseIds: [...picked] }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
      setBusy(false);
    }
  }

  const names = (ids: Iterable<string>) => options.filter((s) => [...ids].includes(s.id)).map((s) => s.name);
  const inNow = names(current);
  const inPicked = names(picked);

  return (
    <>
      <button
        type="button"
        onClick={start}
        className="card mt-3 flex min-h-11 w-full items-center gap-2.5 px-3.5 py-2.5 text-left active:opacity-70"
        data-testid="add-to-suitcase"
      >
        <SuitcaseIcon className="size-5 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[14px]">
          {inNow.length ? (
            <>
              <span className="text-muted">In </span>
              {inNow.join(", ")}
            </>
          ) : (
            <span className="font-medium">Add to suitcase</span>
          )}
        </span>
        <span className="shrink-0 text-[13px] font-semibold text-accent">{inNow.length ? "Change" : "Add"}</span>
      </button>

      <Sheet
        open={open}
        label="Suitcases"
        onClose={() => setOpen(false)}
        head={
          <div className="flex items-center justify-between">
            <h2 className="text-[17px] font-semibold">Suitcases</h2>
            <button type="button" onClick={() => setOpen(false)} className="tap -mr-2 px-2 text-[15px] text-muted active:opacity-60">
              Cancel
            </button>
          </div>
        }
      >
        <div data-testid="add-to-suitcase-sheet">
          <p className="text-[13px] text-muted">Tap every suitcase this look goes in.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setNaming(true)}
              className="chip gap-1.5 border-dashed border-accent/50 text-accent active:bg-sunk"
              data-testid="sheet-new-suitcase"
            >
              <PlusIcon className="size-4" />
              New suitcase
            </button>
            {options.map((s) => {
              const on = picked.has(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setPicked((p) => {
                      const copy = new Set(p);
                      if (on) copy.delete(s.id);
                      else copy.add(s.id);
                      return copy;
                    })
                  }
                  className={`chip gap-1.5 ${on ? "border-accent bg-accent/10 text-accent" : "active:bg-sunk"}`}
                  data-testid="suitcase-chip"
                  data-suitcase-id={s.id}
                >
                  {on && (
                    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="m5 12 5 5 9-10" />
                    </svg>
                  )}
                  {s.name}
                  <span className="font-normal tabular-nums opacity-60">{s.lookCount}</span>
                </button>
              );
            })}
          </div>

          <p className="mt-4 text-[13px] text-muted" data-testid="suitcase-summary">
            {inPicked.length === 0 ? (
              "In no suitcase."
            ) : (
              <>
                In{" "}
                {inPicked.map((n, i) => (
                  <span key={n}>
                    {i > 0 && (i === inPicked.length - 1 ? " and " : ", ")}
                    <strong className="font-semibold text-ink">{n}</strong>
                  </span>
                ))}
                .
              </>
            )}
          </p>

          <div className="mt-4">
            {error && <p className="mb-2 text-[13px] text-danger">{error}</p>}
            <button type="button" onClick={done} disabled={busy} className="btn-block min-h-[52px]" data-testid="add-to-suitcase-done">
              {busy ? "Saving…" : "Done"}
            </button>
          </div>
        </div>
      </Sheet>

      <NameLayer
        open={naming}
        title="New suitcase"
        commitLabel="Create"
        onClose={() => setNaming(false)}
        onCommit={async (name) => {
          const made = await createSuitcaseRequest(name);
          setCreated((c) => [{ id: made.id, name: made.name, lookCount: 0 }, ...c]);
          setPicked((p) => new Set([...p, made.id]));
          // Pops the layer's own history entry, which closes it and leaves
          // the sheet open with the new suitcase ticked.
          window.history.back();
        }}
      />
    </>
  );
}
