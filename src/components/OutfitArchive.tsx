"use client";

/**
 * Putting a saved outfit away, bringing it back — and, since 9 Oct, deleting
 * it.
 *
 * Dominik, first: "The delete shouldn't be a permanent delete, but maybe into
 * like an archive of past outfits." Then, 9 Oct (outfit-edit-01): outfits need
 * a real delete AND a clear meaning for the archive. So there are two, and
 * they must never look alike:
 *
 *   - PUT AWAY (the archive): "not right for now". One column
 *     (`outfits.archived_at`); the pieces, the wear log and the counters stay,
 *     it is out of Outfits and suggestions, and it comes back any time. The
 *     user-facing word is "Put away" everywhere — "Archive" read as a
 *     filing-cabinet word with no promise about what happens to the history.
 *   - GET RID OF (delete): gone for good, with its wear history. Red text, behind an
 *     in-page confirm sheet that says exactly that. Never `window.confirm`,
 *     never the solid accent.
 *
 * Client-safe on purpose: nothing from `lib/outfits/repo` (it pulls in the
 * database), only `fetch` and the router.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { imageUrl } from "@/lib/images/url";
import Sheet from "@/components/Sheet";
import { PUT_AWAY_MEANS } from "@/lib/outfits/source";

/** Six seconds, the same window as the closet's Select-mode Undo. */
const UNDO_MS = 6000;

async function setArchived(id: string, archived: boolean): Promise<void> {
  const res = await fetch(`/api/outfits/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ archived }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
}

/** This list without the Undo line, keeping any search and filters. */
function withoutArchived(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("archived");
  return `${url.pathname}${url.search}`;
}

/**
 * The line /outfits shows right after archiving: what went, and Undo.
 *
 * At the TOP of the list, where the push lands scrolled — a toast at the
 * bottom would sit behind the tab bar on the screen it is meant to reassure.
 * After six seconds it drops the query param, and the subtitle's "N archived"
 * is where the look is found from then on.
 */
export function ArchiveUndo({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => router.replace(withoutArchived(), { scroll: false }), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [router]);

  async function undo() {
    setBusy(true);
    setError(null);
    try {
      await setArchived(id, false);
      router.replace(withoutArchived(), { scroll: false });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not undo. Try again.");
      setBusy(false);
    }
  }

  return (
    <div
      className="card mb-3 flex min-h-11 items-center justify-between gap-3 px-3.5 py-1.5"
      role="status"
      aria-live="polite"
      data-testid="archive-undo"
    >
      <p className="min-w-0 truncate text-[13px] font-medium">
        {error ? <span className="text-danger">{error}</span> : <>Put away “{name}”</>}
      </p>
      <button
        type="button"
        onClick={undo}
        disabled={busy}
        className="tap -my-1 shrink-0 rounded-lg px-2 text-[14px] font-semibold text-accent active:bg-sunk disabled:opacity-50"
      >
        Undo
      </button>
    </div>
  );
}

/**
 * The banner on an archived outfit's own page. It says the look is put away,
 * that nothing was lost, and offers the one action that matters here.
 */
export function ArchivedBanner({ id, since }: { id: string; since: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      await setArchived(id, false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card mb-3 flex items-center gap-3 p-3.5" data-testid="archived-banner">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium leading-tight">Put away {since}</p>
        <p className="mt-0.5 text-[12px] leading-snug text-muted">
          {error ?? "Not in your outfits or suggestions. Its wear history is kept."}
        </p>
      </div>
      <button type="button" onClick={restore} disabled={busy} className="btn-ghost shrink-0 px-4 text-accent">
        Bring back
      </button>
    </div>
  );
}

export interface ArchivedLook {
  id: string;
  name: string;
  since: string;
  pieces: number;
  /** Up to four piece images, drawn at chip size. */
  imageIds: string[];
}

/**
 * The archive. Compact rows rather than full boards: this is a list to find
 * one look in and bring it back, and a 400px board each would put the second
 * "Bring back" below the fold.
 */
export function ArchiveList({ looks }: { looks: ArchivedLook[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  async function restore(look: ArchivedLook) {
    setBusy(look.id);
    setError(null);
    try {
      await setArchived(look.id, false);
      setRestored(look.name);
      router.refresh();
    } catch (err) {
      setError({ id: look.id, text: err instanceof Error ? err.message : "That did not save." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {restored && (
        <p className="card mb-3 px-3.5 py-3 text-[13px] font-medium" role="status" data-testid="restored-line">
          “{restored}” is back in your outfits.
        </p>
      )}

      {looks.length === 0 ? (
        <div className="card px-6 py-10 text-center">
          <p className="text-[15px] font-medium">Nothing put away.</p>
          <p className="mt-1 text-[13px] text-muted">Looks you put away wait here until you bring them back.</p>
        </div>
      ) : (
        <ul className="space-y-2" data-testid="archive-list">
          {looks.map((look) => (
            <li key={look.id} className="card flex items-center gap-3 p-2.5">
              <Link href={`/outfits/${look.id}`} className="flex min-w-0 flex-1 items-center gap-3 active:opacity-70">
                <div className="flex shrink-0 -space-x-3">
                  {look.imageIds.slice(0, 3).map((imageId) => (
                    <div key={imageId} className="cutout-bg size-12 overflow-hidden rounded-xl border border-edge">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageUrl(imageId, "chip")} alt="" loading="lazy" className="size-full object-contain p-1" />
                    </div>
                  ))}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium leading-tight">{look.name}</p>
                  <p className="mt-0.5 truncate text-[12px] text-muted">
                    {error?.id === look.id ? (
                      <span className="text-danger">{error.text}</span>
                    ) : (
                      // The page is titled Put away; the row only needs the date, and
                      // "put away 9 Oct 2026" truncated mid-date at 430px.
                      `${look.pieces} ${look.pieces === 1 ? "piece" : "pieces"} · ${look.since}`
                    )}
                  </p>
                </div>
              </Link>
              <button
                type="button"
                onClick={() => restore(look)}
                disabled={busy === look.id}
                className="btn-ghost shrink-0 px-3.5 text-[14px] text-accent"
                data-testid="bring-back"
              >
                Bring back
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

async function deleteRequest(id: string): Promise<void> {
  const res = await fetch(`/api/outfits/${id}`, { method: "DELETE" });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not go through. Try again.");
}

/**
 * "Get rid of this look?" — the in-page confirm, shared by the outfit page and the
 * builder (which used `window.confirm`, against the house rule). It says what
 * goes with it, because the difference from Put away IS the wear history.
 * On success it lands on /outfits.
 */
export function DeleteOutfitSheet({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteRequest(id);
      router.replace("/outfits");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not go through. Try again.");
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      label="Get rid of this look?"
      onClose={onClose}
      head={<h2 className="text-[17px] font-semibold tracking-tight">Get rid of this look?</h2>}
    >
      <div className="space-y-3 pt-1" data-testid="delete-sheet">
        <p className="text-[14px] leading-relaxed text-muted">
          Its wear history goes too. This can&apos;t be undone. The garments stay in your closet.
        </p>
        {error && (
          <p className="text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={confirm}
          disabled={busy}
          className="btn-ghost w-full border-danger/40 text-danger disabled:opacity-50"
          data-testid="delete-confirm"
        >
          {busy ? "Getting rid of it…" : "Get rid of"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="tap w-full text-[15px] font-medium text-muted active:opacity-60"
          data-testid="delete-cancel"
        >
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/**
 * Edit pieces — the one action that sits under the board (outfit-actions-02).
 *
 * It used to share a row with Put away and Get rid of, with a wrapped line
 * under it explaining Put away; the three plus the line read as a cluttered
 * strip right under the look. Editing is the action you reach for while
 * looking at the board, so it stays there, alone. The two that END the look's
 * life on this page moved to the foot of it (OutfitEndActions).
 *
 * `children` is Add to suitcase, the one other thing done while looking at it.
 */
export function EditPiecesChip({ id, children }: { id: string; children?: React.ReactNode }) {
  return (
    <div className="mt-3 flex gap-2">
      <Link
        href={`/build?outfit=${encodeURIComponent(id)}`}
        className="chip tap shrink-0 gap-1.5 text-ink active:opacity-70"
        data-testid="edit-pieces"
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 20h4L19 9l-4-4L4 16v4Z" />
          <path d="m13.5 6.5 4 4" />
        </svg>
        Edit pieces
      </Link>
      {children}
    </div>
  );
}

/** Get rid of's one line. The difference from Put away IS the wear history. */
export const GET_RID_OF_MEANS = "Deletes the look and its wear history. The clothes stay in your closet.";

/**
 * Put away for later and Get rid of, at the END of the outfit page
 * (outfit-actions-02): two quiet full-width rows split by a hairline, each
 * with its one-line meaning beneath, so the difference between them is read
 * before either is tapped. Closet words, the owner's choice (9 Oct):
 * "Archive" and "Delete" are filing-cabinet words.
 *
 * Nothing solid: the page's one solid action is logging a wearing. Get rid of
 * is red text and opens the in-page confirm sheet; Put away acts at once
 * (/outfits offers Undo, and Put away brings it back).
 *
 * An archived look offers only Get rid of; its banner carries Bring back.
 */
export function OutfitEndActions({
  id,
  archived,
  after = "/outfits",
}: {
  id: string;
  archived: boolean;
  /** Where Put away lands — the beta when the look was opened from it. */
  after?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const close = useCallback(() => setConfirming(false), []);

  async function putAway() {
    setBusy(true);
    setError(null);
    try {
      await setArchived(id, true);
      // Both lists show the Undo line; a suitcase has none, so it is left alone.
      const list = /^\/outfits(\/beta)?(\?|$)/.test(after);
      router.push(list ? `${after}${after.includes("?") ? "&" : "?"}archived=${encodeURIComponent(id)}` : after);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
      setBusy(false);
    }
  }

  const row = "flex min-h-11 w-full flex-col items-start gap-0.5 py-3 text-left active:opacity-60 disabled:opacity-50";
  return (
    <div className="mt-8 divide-y divide-edge border-y border-edge" data-testid="outfit-actions">
      {!archived && (
        <button type="button" onClick={putAway} disabled={busy} className={row} data-testid="archive-outfit">
          <span className="text-[15px] font-medium text-ink" data-testid="archive-outfit-label">
            {busy ? "Putting away…" : "Put away for later"}
          </span>
          <span className="text-[12px] leading-snug text-muted" data-testid="put-away-means">
            {error ? <span className="text-danger">{error}</span> : PUT_AWAY_MEANS}
          </span>
        </button>
      )}
      <button type="button" onClick={() => setConfirming(true)} className={row} data-testid="delete-outfit">
        <span className="text-[15px] font-medium text-danger" data-testid="delete-outfit-label">
          Get rid of
        </span>
        <span className="text-[12px] leading-snug text-muted" data-testid="get-rid-of-means">
          {GET_RID_OF_MEANS}
        </span>
      </button>
      <DeleteOutfitSheet id={id} open={confirming} onClose={close} />
    </div>
  );
}
