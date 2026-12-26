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
 * "Add to suitcase", wherever a saved look is on screen: its own page, and the
 * moment after saving one in the stylist or the builder, which is when a trip
 * is being planned. A chip that says where the look is, and a sheet of
 * suitcase chips with "New suitcase" first.
 *
 * A look can be in as many suitcases as she likes, so the chips are a
 * multi-select. Nothing is written until Done — one PUT for the whole set —
 * so Cancel means cancel. A new suitcase made from here gets the look at once
 * and the sheet closes: naming it was the decision, and a Done after Create
 * was a second yes to the same question.
 *
 * `suitcases` and `current` come from the server on the look's page; without
 * them (a look saved a second ago) the sheet asks when it opens.
 */
export default function AddToSuitcase({
  outfitId,
  suitcases: given,
  current: givenCurrent,
}: {
  outfitId: string;
  suitcases?: SuitcaseOption[];
  current?: string[];
}) {
  const router = useRouter();
  const [fetched, setFetched] = useState<{ suitcases: SuitcaseOption[]; current: string[] } | null>(null);
  const initial = given ?? fetched?.suitcases ?? [];
  const current = givenCurrent ?? fetched?.current ?? [];
  const loading = !given && !fetched;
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
    if (!given) void load();
  }

  async function load() {
    try {
      const res = await fetch("/api/suitcases");
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: { suitcases: { id: string; name: string; outfitIds: string[] }[] };
      } | null;
      if (!res.ok || !body?.ok || !body.data) throw new Error();
      const all = body.data.suitcases;
      const inThese = all.filter((s) => s.outfitIds.includes(outfitId)).map((s) => s.id);
      setFetched({
        suitcases: all.map((s) => ({ id: s.id, name: s.name, lookCount: s.outfitIds.length })),
        current: inThese,
      });
      setPicked(new Set(inThese));
    } catch {
      setError("Your suitcases did not load. Close this and try again.");
    }
  }

  async function save(ids: Set<string>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/outfits/${outfitId}/suitcases`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ suitcaseIds: [...ids] }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
      setOpen(false);
      setBusy(false);
      setFetched((f) => (f ? { suitcases: options, current: [...ids] } : f));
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
        className="chip tap min-w-0 max-w-full gap-1.5 border-accent/40 text-accent active:opacity-70"
        data-testid="add-to-suitcase"
      >
        <SuitcaseIcon className="size-4 shrink-0" />
        <span className="truncate">{inNow.length ? `In ${inNow.join(", ")}` : "Add to suitcase"}</span>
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
              disabled={loading || busy}
              className="chip gap-1.5 border-dashed border-accent/50 text-accent active:bg-sunk disabled:opacity-50"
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
            <button type="button" onClick={() => void save(picked)} disabled={busy || loading} className="btn-block min-h-[52px]" data-testid="add-to-suitcase-done">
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
          const next = new Set([...picked, made.id]);
          setPicked(next);
          // Pops the layer's own history entry, which closes it. If the save
          // fails the sheet is still there, with the new suitcase ticked.
          window.history.back();
          await save(next);
        }}
      />
    </>
  );
}
